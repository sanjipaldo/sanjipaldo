// 관리자 메뉴 '출금 대조' — 2026-12-15 관리자 요청("클로브처럼 원페이지로 — 출금했으면 공급사한테 세금계산서를 받았냐 안 받았냐 ·
// 출금됐는데 아직 못 받은 것") 한 표 화면 시험. 서버 응답을 흉내 내 화면만 봅니다(오늘 2026-12-14):
//  · 숫자 카드 3개(세금계산서 미수취 · 기한 지남(미발행) · 누구에게 보낸 돈인지 모름) → 누르면 그 거르기
//  · 공급사 표: 확인할 것(미발행·금액 다름·기다리는 중) 기본 · 상태·검색(이름·사업자등록번호) · 기간(모든 달 / 달) · 합계
//  · 줄을 누르면 그 공급사 출금·세금계산서(supplier=)가 펼쳐짐 · 대량이체는 그 공급사 몫 · 주소 ?supplier= · ?month=
//  · 누구에게 보낸 돈인지 모르는 출금 칸 → 공급사 정하기 · 공급사 지급 아님(list=ignored) → 원래대로 · 규칙 풀기
//  · 30분 넘게 안 가져왔으면 한 번 저절로 가져오기 · 지금 가져오기 · 바로빌 계좌 등록 창 · 바로빌 준비 안 됨 · 045 표가 없는 DB
//  · 2026-12-15 바로빌 계좌조회를 늦게 등록: 통장 내역 전 지급은 지급 기록으로 셈(보낸 돈 칸 · 펼친 칸 · 알림) · 계좌는 등록됐는데 출금이 아직 없음 · 받은 세금계산서가 아직 없음
//  · 2026-12-15 두 번째 요청: 기간 8월부터 · 상태 탭 6개(예전 select) · 매출처(위탁셀러) 환불 · 고친 출금(list=decided)과 원래대로 · 정한 뒤 알림의 되돌리기(undo)
//  · 2026-12-15 네 번째 요청: 기간 1월부터(달 12개) · 통장 내역이 늦게 시작하면 알림에 '예전 내역 올리기' · 다섯 번째: '못 받은 돈' → '세금계산서 미수취'
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { PurchaseReconcileAdmin } from "@/pages/admin/PurchaseReconcileAdmin";
import { reconcileAttention, reconcileRowKind } from "@/pages/admin/purchase-reconcile-parts";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: (data as { message?: string })?.message ?? "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

type Call = { url: URL; method: string; body: Record<string, unknown> | undefined; form?: FormData };
const calls: Call[] = [];
function stubApi(handler: (url: URL, method: string, body: Record<string, unknown> | undefined, form?: FormData) => Response | undefined) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    // 파일 올리기(예전 내역 올리기)는 multipart
    const form = init?.body instanceof FormData ? init.body : undefined;
    calls.push({ url, method, body, form });
    return handler(url, method, body, form) ?? json({ message: "없는 주소" }, 404);
  }));
}
const API = "/api/baljuora/admin/tax-invoices/reconcile";
const callsTo = (path: string, method = "GET") => calls.filter((call) => call.url.pathname === `${API}${path}` && call.method === method);
const reads = (pick: (params: URLSearchParams) => boolean) => callsTo("").filter((call) => pick(call.url.searchParams));

const payout = (supplierName: string, amount: number, paidOn: string, start = "2026-11-30", end = "2026-12-06") => ({ id: `${supplierName}|w:${start}`, supplierName, kind: "weekly", period: start, start, end, amount, paidOn });
const received = (amount: number, key: string, taxType = 3) => ({ status: "received", how: "exact", expected: amount, received: amount, deadline: "2027-01-10", invoices: [{ key, writeDate: "2026-12-06", total: amount, taxType, corpName: "" }] });

function withdrawal(partial: Record<string, unknown>) {
  return { id: "acct|R0", date: "2026-12-08", time: "10:15", amount: 0, account: "하나은행 1234", text: "", status: "linked", how: "name", supplierName: null as string | null, candidates: [] as string[], decided: false, decidedBy: null as string | null, decidedAt: null as string | null, ignoreReason: null as string | null, rule: null as unknown, rulable: true, payouts: [] as ReturnType<typeof payout>[], invoice: null as unknown, noBusinessNumber: false, received: 0, shares: [] as unknown[], ...partial };
}

const W = {
  spring: withdrawal({ id: "acct|R1", text: "봄날농원 · 인터넷", amount: 1_200_000, supplierName: "봄날농원", payouts: [payout("봄날농원", 1_200_000, "2026-12-08")], invoice: received(1_200_000, "20261206-41000000-00000001"), received: 1_200_000 }),
  rent: withdrawal({ id: "acct|R2", date: "2026-12-10", time: "09:00", text: "건물임대료 · 12월분 · 인터넷", amount: 2_000_000, status: "unknown", how: null }),
  sandeul: withdrawal({ id: "acct|R3", date: "2026-12-10", time: "11:30", text: "산들농장 · 인터넷", amount: 700_000, status: "no_record", supplierName: "산들농장", invoice: { status: "partial", how: null, expected: 700_000, received: 650_000, deadline: "2027-01-10", invoices: [{ key: "20261210-41000000-00000066", writeDate: "2026-12-10", total: 650_000, taxType: 1, corpName: "산들농장" }] }, received: 650_000 }),
  bulk: withdrawal({ id: "acct|R4", date: "2026-12-09", time: "09:00", text: "대량이체 · 2건", amount: 500_000, how: "bulk", payouts: [payout("하늘과수원", 300_000, "2026-12-09"), payout("구름유통", 200_000, "2026-12-09")], invoice: { status: "waiting", how: null, expected: 500_000, received: 300_000, deadline: "2027-01-10", invoices: [] }, received: 300_000, shares: [{ supplierName: "구름유통", sent: 200_000, received: 0 }, { supplierName: "하늘과수원", sent: 300_000, received: 300_000 }] }),
  field: withdrawal({ id: "acct|R5", date: "2026-11-30", time: "08:30", text: "들녘농원", amount: 800_000, supplierName: "들녘농원", payouts: [payout("들녘농원", 800_000, "2026-11-30", "2026-11-01", "2026-11-30")], invoice: { status: "missing", how: null, expected: 800_000, received: 0, deadline: "2026-12-10", invoices: [] } }),
  card: withdrawal({ id: "acct|R6", date: "2026-12-11", time: "14:00", text: "카드대금", amount: 330_000, status: "ignored", how: "decision", decided: true, decidedBy: "kim@doogo.test", decidedAt: "2026-12-11T05:00:00.000Z", ignoreReason: "other" }),
  kim: withdrawal({ id: "acct|R7", date: "2026-12-12", time: "16:20", text: "김바다", amount: 410_000, status: "unknown", how: null, candidates: ["바다상회"] }),
  rent2: withdrawal({ id: "acct|R8", date: "2026-12-13", time: "09:00", text: "건물 임대료 · 1월분", amount: 2_000_000, status: "ignored", how: "rule", ignoreReason: "other", rule: { kind: "ignore", supplierName: null, by: "kim@doogo.test", at: "2026-12-12T01:00:00.000Z", count: 2 } }),
  // 2026-12-15 두 번째: 매출처(위탁셀러) 환불 · 직접 고친 공급사 지급
  refund: withdrawal({ id: "acct|R9", date: "2026-12-12", time: "11:00", text: "나도건강 · 환불", amount: 35_000, status: "ignored", how: "decision", decided: true, decidedBy: "lee@doogo.test", decidedAt: "2026-12-13T02:30:00.000Z", ignoreReason: "refund" }),
  sea: withdrawal({ id: "acct|R10", date: "2026-12-08", time: "10:30", text: "이바다 · 인터넷", amount: 550_000, how: "decision", decided: true, supplierName: "바다상회", decidedBy: "lee@doogo.test", decidedAt: "2026-12-14T01:10:00.000Z", payouts: [payout("바다상회", 550_000, "2026-12-08")], invoice: received(550_000, "20261206-41000000-00000011"), received: 550_000 })
};
const ROWS = [W.spring, W.rent, W.sandeul, W.bulk, W.field, W.card, W.kim, W.rent2];

const INVOICE_SANDEUL = { key: "20261210-41000000-00000066", writeDate: "2026-12-10", issueDate: "2026-12-10", supplierName: "산들농장", corpName: "산들농장", total: 650_000, supply: 590_909, tax: 59_091, taxType: 1, modified: false, itemName: "농산물", late: false, linked: false };
const INVOICE_SPRING = { key: "20261206-41000000-00000001", writeDate: "2026-12-06", issueDate: "2026-12-06", supplierName: "봄날농원", corpName: "봄날농원", total: 1_200_000, supply: 1_200_000, tax: 0, taxType: 3, modified: false, itemName: "사과", late: false, linked: true };

const amount = (count: number, value: number) => ({ count, amount: value });
const statuses = (missing: [number, number], partial: [number, number], waiting: [number, number], got: [number, number]) => ({ missing: amount(...missing), partial: amount(...partial), waiting: amount(...waiting), received: amount(...got) });
/** 그 달 공급사마다 센 것(2026-12-15 세 번째 — 달마다 대조 줄): [미발행, 금액 다름, 기다리는 중, 받음] 공급사 수 · 세금계산서 미수취 · 기한 지남 */
const supplierCounts = (byStatus: [number, number, number, number], owed: [number, number], late: [number, number]) => ({
  count: byStatus.reduce((sum, value) => sum + value, 0),
  statuses: { missing: byStatus[0], partial: byStatus[1], waiting: byStatus[2], received: byStatus[3] },
  owed: amount(...owed),
  late: amount(...late)
});

const MONTHS = [
  {
    month: "2026-12",
    withdrawals: amount(7, 7_140_000),
    // 그 달 통장 입금 전체(2026-12-16 '총 입금')
    deposits: amount(12, 9_800_000),
    sent: amount(3, 2_400_000),
    fromPayouts: amount(0, 0),
    received: 2_150_000,
    diff: -250_000,
    manual: 0,
    statuses: statuses([0, 0], [1, 700_000], [1, 200_000], [2, 1_500_000]),
    // 산들농장 50,000원 덜 받음 + 구름유통 200,000원 기다리는 중
    supplierCounts: supplierCounts([0, 1, 1, 2], [2, 250_000], [0, 0]),
    deadline: "2027-01-10",
    unknown: amount(2, 2_410_000),
    ignored: amount(2, 2_330_000),
    refunds: amount(0, 0),
    payoutsWithoutBank: amount(1, 300_000),
    invoices: { count: 2, amount: 1_850_000, unmatched: amount(1, 650_000) }
  },
  {
    month: "2026-11",
    withdrawals: amount(1, 800_000),
    deposits: amount(8, 3_200_000),
    sent: amount(1, 800_000),
    fromPayouts: amount(0, 0),
    received: 0,
    diff: -800_000,
    manual: 0,
    statuses: statuses([1, 800_000], [0, 0], [0, 0], [0, 0]),
    supplierCounts: supplierCounts([1, 0, 0, 0], [1, 800_000], [1, 800_000]),
    deadline: "2026-12-10",
    unknown: amount(0, 0),
    ignored: amount(0, 0),
    refunds: amount(0, 0),
    payoutsWithoutBank: amount(0, 0),
    invoices: { count: 0, amount: 0, unmatched: amount(0, 0) }
  },
  // 출금 대조 시작(2026-01 — 2026-12-15 네 번째 요청 전에는 2026-08) ~ 10월: 이 흉내에서는 출금 없음
  ...["2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02", "2026-01"].map((month) => ({
    month,
    withdrawals: amount(0, 0),
    deposits: amount(0, 0),
    sent: amount(0, 0),
    fromPayouts: amount(0, 0),
    received: 0,
    diff: 0,
    manual: 0,
    statuses: statuses([0, 0], [0, 0], [0, 0], [0, 0]),
    supplierCounts: supplierCounts([0, 0, 0, 0], [0, 0], [0, 0]),
    deadline: null,
    unknown: amount(0, 0),
    ignored: amount(0, 0),
    refunds: amount(0, 0),
    payoutsWithoutBank: amount(0, 0),
    invoices: { count: 0, amount: 0, unmatched: amount(0, 0) }
  }))
];

const supplierRow = (supplierName: string, businessNumber: string | null, status: string | null, sent: number, got: number, extra: Record<string, unknown> = {}) => ({
  supplierName,
  businessNumber,
  status,
  sent: amount(sent > 0 ? 1 : 0, sent),
  fromPayouts: amount(0, 0),
  received: got,
  diff: got - sent,
  manual: 0,
  statuses: statuses(status === "missing" ? [1, sent] : [0, 0], status === "partial" ? [1, sent] : [0, 0], status === "waiting" ? [1, sent] : [0, 0], status === "received" ? [1, sent] : [0, 0]),
  deadline: null,
  noBusinessNumber: businessNumber === null,
  payoutsWithoutBank: amount(0, 0),
  invoices: { count: 0, amount: 0, unmatched: amount(0, 0) },
  ...extra
});

const BY_SUPPLIER = [
  supplierRow("들녘농원", "777-81-00006", "missing", 800_000, 0, { deadline: "2026-12-10" }),
  supplierRow("산들농장", "444-81-00003", "partial", 700_000, 650_000, { invoices: { count: 1, amount: 650_000, unmatched: amount(1, 650_000) } }),
  supplierRow("구름유통", "666-81-00005", "waiting", 200_000, 0, { deadline: "2027-01-10" }),
  supplierRow("봄날농원", "220-81-00001", "received", 1_200_000, 1_200_000, { invoices: { count: 1, amount: 1_200_000, unmatched: amount(0, 0) } }),
  // ±10원 안에서 맞춘 '받음'(5원 덜 옴) — 세금계산서 미수취 카드·합계에 넣지 않음
  supplierRow("하늘과수원", "555-81-00004", "received", 300_000, 299_995),
  supplierRow("명일엠에스", null, null, 0, 0, { payoutsWithoutBank: amount(1, 300_000) })
];

const SYNC = { at: "2026-12-14T03:00:00.000Z", env: "live", trigger: "admin", bank: { ok: true, error: null as string | null, rows: 8, from: "2026-11-01", to: "2026-12-14", partial: false, accounts: [{ bankName: "하나은행", tail: "1234", alias: "" }] }, invoices: { ok: true, error: null, rows: 6, from: "2026-10-01", to: "2026-12-14", partial: false }, autoConfirmed: 0 };

function viewOf(partial: Record<string, unknown> = {}) {
  return {
    month: "all",
    list: "unknown",
    supplier: null,
    withdrawalsTotal: 2,
    env: "live",
    ready: true,
    sync: SYNC,
    stale: false,
    barobill: { ready: true, problem: null },
    hasBankData: true,
    bankFrom: "2026-01-05" as string | null,
    hasInvoiceData: true,
    totals: { withdrawals: 8, withdrawalAmount: 7_940_000, linked: 3, noRecord: 1, unknown: 2, ignored: 2, refunds: 0, decided: 2, received: 1, partial: 1, waiting: 1, missing: 1, missingAmount: 800_000 },
    withdrawals: [W.kim, W.rent],
    payoutsWithoutBank: [] as unknown[],
    payoutsBeforeBank: [] as unknown[],
    supplierInvoices: [] as unknown[],
    otherInvoices: { count: 1, amount: 55_000 },
    open: { missing: 1, missingAmount: 800_000, months: ["2026-11"] },
    suppliers: ["구름유통", "들녘농원", "명일엠에스", "바다상회", "봄날농원", "산들농장", "하늘과수원"],
    months: MONTHS,
    bySupplier: BY_SUPPLIER,
    ...partial
  };
}

/** 펼친 공급사 응답(supplier=) */
function detailOf(name: string) {
  const withdrawals = ROWS.filter((row) => row.supplierName === name || row.payouts.some((item) => item.supplierName === name));
  const supplierInvoices = [INVOICE_SANDEUL, INVOICE_SPRING].filter((item) => item.supplierName === name);
  const payoutsWithoutBank = name === "명일엠에스"
    ? [{ ...payout("명일엠에스", 300_000, "2026-12-02", "2026-11-01", "2026-11-30"), kind: "monthly", period: "2026-11", invoice: { status: "waiting", how: null, expected: 300_000, received: 0, deadline: "2026-12-10", invoices: [] }, noBusinessNumber: true }]
    : [];
  return viewOf({ list: "all", supplier: name, withdrawals, withdrawalsTotal: withdrawals.length, supplierInvoices, payoutsWithoutBank });
}

/** 11월만: 들녘농원 미발행 한 곳 */
const NOVEMBER = viewOf({ month: "2026-11", withdrawals: [], withdrawalsTotal: 0, bySupplier: [BY_SUPPLIER[0]], totals: { ...viewOf().totals, unknown: 0, ignored: 0, decided: 0 } });
const IGNORED = viewOf({ list: "ignored", withdrawals: [W.rent2, W.card], withdrawalsTotal: 2 });
const REFUNDS = viewOf({ list: "refund", withdrawals: [W.refund], withdrawalsTotal: 1 });
/** 고친 출금(최근 고친 것부터): 바다상회로 고침 → 매출처 환불 → 규칙으로 정해진 1월분 임대료 → 카드대금 */
const DECIDED = viewOf({ list: "decided", withdrawals: [W.sea, W.refund, W.rent2, W.card], withdrawalsTotal: 4 });

/** 기본 흉내: 기간·목록·공급사에 맞는 응답 */
function routes(override: { summary?: ReturnType<typeof viewOf>; november?: ReturnType<typeof viewOf> } = {}) {
  return (url: URL) => {
    if (url.pathname !== API) return undefined;
    const params = url.searchParams;
    if (params.get("supplier")) return json(detailOf(params.get("supplier")!));
    if (params.get("list") === "ignored") return json(IGNORED);
    if (params.get("list") === "refund") return json(REFUNDS);
    if (params.get("list") === "decided") return json(DECIDED);
    if (params.get("month") === "2026-11") return json(override.november ?? NOVEMBER);
    return json(override.summary ?? viewOf());
  };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
}

function renderPage(path = "/admin/purchaseReconcile") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/purchaseReconcile" element={<><PurchaseReconcileAdmin /><LocationProbe /></>} />
      </Routes>
    </MemoryRouter>
  );
}

const search = () => decodeURIComponent(screen.getByTestId("location").textContent ?? "");
const textOf = (element: Element | null) => element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const table = () => screen.getByRole("list", { name: "공급사마다 보낸 돈과 받은 세금계산서" });
const lines = () => Array.from(table().querySelectorAll<HTMLButtonElement>("button.prc-line"));
const names = () => lines().map((line) => line.querySelector(".prc-c-name b")?.textContent);
const lineOf = (name: string) => lines().find((line) => line.querySelector(".prc-c-name b")?.textContent === name)!;
/** 위 숫자 카드(표 줄에도 같은 말 — 예: "기한 지남" — 이 있어 카드 칸 안에서만 찾음) */
const card = (label: RegExp) => within(document.querySelector(".prc-cards") as HTMLElement).getByRole("button", { name: label });
const select = (name: string) => screen.getByRole("combobox", { name }) as HTMLSelectElement;
/** 상태 탭(2026-12-15 두 번째 — 예전 상태 select) */
const tabs = () => screen.getAllByRole("tab");
const tab = (label: string) => tabs().find((item) => textOf(item).startsWith(label)) as HTMLButtonElement;
const selectedTab = () => textOf(tabs().find((item) => item.getAttribute("aria-selected") === "true") ?? null);
const searchBox = () => screen.getByRole("searchbox", { name: "공급사 검색" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-14T03:00:00.000Z"));
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("출금 대조 — 한 표", () => {
  it("확인할 것 고르는 규칙: 미발행·확인 필요·금액 다름·기다리는 중 · 줄 종류(맞음·공급사 지급 아님)", () => {
    expect(ROWS.map((row) => reconcileAttention(row as never))).toEqual([null, "unknown", "partial", "waiting", "missing", null, "unknown", null]);
    expect(ROWS.map((row) => reconcileRowKind(row as never))).toEqual(["received", "unknown", "partial", "waiting", "missing", "ignored", "unknown", "ignored"]);
  });

  it("모든 달 한 표: 숫자 카드 3개 · 확인할 것(미발행 → 금액 다름 → 기다리는 중) 기본 · 사업자등록번호 · 세금계산서 미수취 · 세금계산서 상태 · 합계", async () => {
    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toEqual(["들녘농원", "산들농장", "구름유통"]));
    // 처음 읽기: 모든 달 · 확인 필요 출금만
    expect(callsTo("")[0].url.searchParams.get("month")).toBe("all");
    expect(callsTo("")[0].url.searchParams.get("list")).toBe("unknown");
    // 숫자 카드: 세금계산서 미수취 = 800,000 + 50,000 + 200,000 · 기한 지남 = 들녘농원 · 모름 = 12월 2건
    expect(textOf(card(/세금계산서 미수취/))).toContain("공급사 3곳1,050,000원");
    expect(card(/세금계산서 미수취/).getAttribute("aria-pressed")).toBe("true");
    expect(textOf(card(/기한 지남/))).toContain("공급사 1곳800,000원");
    expect(textOf(card(/누구에게 보낸 돈인지 모름/))).toContain("출금 2건2,410,000원");
    // 줄
    const field = lineOf("들녘농원");
    expect(field.className).toContain("is-missing");
    expect(textOf(field.querySelector(".prc-c-name"))).toBe("들녘농원777-81-00006");
    expect(textOf(field.querySelector(".prc-c-sent"))).toBe("보낸 돈800,000원출금 1건");
    expect(textOf(field.querySelector(".prc-c-got"))).toBe("받은 세금계산서0원없음");
    expect(textOf(field.querySelector(".prc-c-owed"))).toBe("세금계산서 미수취800,000원기한 지난 것 있음");
    expect(textOf(field.querySelector(".prc-c-state"))).toBe("미발행12월 10일 기한 지남");
    expect(textOf(lineOf("산들농장").querySelector(".prc-c-state"))).toBe("금액 다름50,000원 덜 받음");
    expect(textOf(lineOf("산들농장").querySelector(".prc-tags"))).toBe("짝 없는 세금계산서 1장");
    expect(textOf(lineOf("구름유통").querySelector(".prc-c-state"))).toBe("기다리는 중1월 10일까지 받으면 돼요");
    expect(textOf(lineOf("구름유통").querySelector(".prc-c-owed"))).toBe("세금계산서 미수취200,000원기한 전");
    // 합계(보이는 줄)
    expect(Array.from(document.querySelectorAll(".prc-foot-sum > *")).map(textOf)).toEqual(["보낸 돈 1,700,000원", "받은 세금계산서 650,000원", "세금계산서 미수취 1,050,000원"]);
    // 상태 탭 6개(표 판 맨 위 — 예전 select는 없음): 전체 → 받은 곳·보낸 돈 없는 곳도
    expect(tabs().map(textOf)).toEqual(["확인할 것 3", "미발행(기한 지남) 1", "금액 다름 1", "기다리는 중 1", "모두 받음 2", "전체 6"]);
    expect(screen.queryByRole("combobox", { name: "상태" })).toBeNull();
    expect(selectedTab()).toBe("확인할 것 3");
    expect(screen.getByRole("tablist", { name: "세금계산서 상태" }).compareDocumentPosition(screen.getByRole("searchbox", { name: "공급사 검색" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("prc-tab-todo");
    fireEvent.click(tab("전체"));
    expect(selectedTab()).toBe("전체 6");
    expect(names()).toEqual(["들녘농원", "산들농장", "구름유통", "봄날농원", "하늘과수원", "명일엠에스"]);
    expect(textOf(lineOf("봄날농원").querySelector(".prc-c-state"))).toBe("받음보낸 돈만큼 받음");
    expect(textOf(lineOf("봄날농원").querySelector(".prc-c-owed"))).toBe("세금계산서 미수취0원다 받음");
    expect(textOf(lineOf("하늘과수원").querySelector(".prc-c-owed"))).toBe("세금계산서 미수취0원다 받음");
    const none = lineOf("명일엠에스");
    expect(textOf(none.querySelector(".prc-c-name"))).toContain("사업자등록번호 없음");
    expect(textOf(none.querySelector(".prc-c-name"))).toContain("통장에서 못 찾은 지급 1건");
    expect(textOf(none.querySelector(".prc-c-state"))).toBe("보낸 돈 없음통장에서 못 찾은 지급만 있어요");
    expect(textOf(none.querySelector(".prc-c-owed"))).toBe("세금계산서 미수취–");
    // 카드를 누르면 그 거르기
    fireEvent.click(card(/기한 지남/));
    expect(names()).toEqual(["들녘농원"]);
    expect(selectedTab()).toBe("미발행(기한 지남) 1");
    // 탭은 ←·→·Home·End로도(고르면 바로 그 탭)
    fireEvent.keyDown(tab("미발행"), { key: "ArrowRight" });
    expect(selectedTab()).toBe("금액 다름 1");
    expect(names()).toEqual(["산들농장"]);
    expect(document.activeElement).toBe(tab("금액 다름"));
    fireEvent.keyDown(tab("금액 다름"), { key: "Home" });
    expect(selectedTab()).toBe("확인할 것 3");
    fireEvent.keyDown(tab("확인할 것"), { key: "ArrowLeft" });
    expect(selectedTab()).toBe("전체 6");
    // 검색: 이름 · 사업자등록번호 숫자
    fireEvent.keyDown(tab("전체"), { key: "End" });
    fireEvent.change(searchBox(), { target: { value: "봄날" } });
    expect(names()).toEqual(["봄날농원"]);
    fireEvent.change(searchBox(), { target: { value: "666-81" } });
    expect(names()).toEqual(["구름유통"]);
    fireEvent.change(searchBox(), { target: { value: "없는곳" } });
    expect(screen.getByText("찾는 공급사가 없어요.")).toBeTruthy();
  });

  it("줄을 누르면 그 공급사 출금·세금계산서가 펼쳐짐(supplier=) · 대량이체는 그 공급사 몫 · 짝 없는 세금계산서 · 통장에서 못 찾은 지급 · 주소 ?supplier=", async () => {
    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toEqual(["들녘농원", "산들농장", "구름유통"]));
    fireEvent.click(lineOf("구름유통"));
    await waitFor(() => expect(search()).toBe("?supplier=구름유통"));
    expect(lineOf("구름유통").getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(reads((params) => params.get("supplier") === "구름유통")).toHaveLength(1));
    expect(reads((params) => params.get("supplier") === "구름유통")[0].url.searchParams.get("month")).toBe("all");
    const detail = await screen.findByLabelText("구름유통 출금과 세금계산서");
    const bulk = (await within(detail).findByText("대량이체 · 2건")).closest("li") as HTMLElement;
    expect(textOf(bulk.querySelector(".prc-d-amount"))).toBe("200,000원보낸 돈");
    expect(within(bulk).getByText("대량이체 500,000원 중 이 공급사 몫")).toBeTruthy();
    expect(within(bulk).getByText("11.30~12.6 판매분 정산")).toBeTruthy();
    expect(textOf(bulk.querySelector(".prc-d-inv"))).toContain("기다리는 중1월 10일까지 받아야 해요 · 함께 받을 500,000원");
    expect(within(detail).getByText("이 기간에 이 공급사가 보낸 세금계산서가 없어요.")).toBeTruthy();
    // 다시 누르면 접힘
    fireEvent.click(lineOf("구름유통"));
    await waitFor(() => expect(search()).toBe(""));
    expect(screen.queryByLabelText("구름유통 출금과 세금계산서")).toBeNull();

    // 산들농장: 지급 기록 없는 출금 · 금액 다름 · 짝 없는 세금계산서
    fireEvent.click(lineOf("산들농장"));
    const sandeul = await screen.findByLabelText("산들농장 출금과 세금계산서");
    expect(await within(sandeul).findByText(/지급 기록이 없어 출금 금액으로 맞춰요/)).toBeTruthy();
    expect(textOf(within(sandeul).getByText("산들농장 · 인터넷").closest("li")!.querySelector(".prc-d-inv"))).toContain("금액 다름받을 700,000원 · 받은 650,000원");
    const invoice = within(sandeul).getByText("세금계산서(과세) · 농산물").closest("li") as HTMLElement;
    expect(textOf(invoice)).toContain("20261210-41000000-00000066");
    expect(textOf(invoice)).toContain("짝 없음");
    // 명일엠에스(전체에서): 통장에서 못 찾은 지급
    fireEvent.click(tab("전체"));
    fireEvent.click(lineOf("명일엠에스"));
    const myeongil = await screen.findByLabelText("명일엠에스 출금과 세금계산서");
    expect(await within(myeongil).findByText("통장 출금에서 못 찾은 지급")).toBeTruthy();
    expect(search()).toBe("?supplier=명일엠에스");
  });

  it("주소로 연 공급사(?supplier=)는 거르기에 걸려도 보이게(전체로) 펼쳐 둠 · 기간을 달로 바꾸면 ?month= 와 그 달 표", async () => {
    stubApi(routes());
    renderPage("/admin/purchaseReconcile?supplier=봄날농원");
    await waitFor(() => expect(selectedTab()).toBe("전체 6"));
    await waitFor(() => expect(lineOf("봄날농원").getAttribute("aria-expanded")).toBe("true"));
    const detail = await screen.findByLabelText("봄날농원 출금과 세금계산서");
    expect(textOf((await within(detail).findByText("봄날농원 · 인터넷")).closest("li")!.querySelector(".prc-d-inv"))).toContain("받음금액이 같은 한 장");
    expect(textOf(within(detail).getByText("계산서(면세) · 사과").closest("li"))).toContain("출금과 맞음");

    // 기간: 모든 달(2026년 1월부터 — 출금 대조 시작, 2026-12-15 네 번째 요청 전에는 8월) · 12월 · 11월(미발행 1) · 10월 ~ 1월
    expect(Array.from(select("기간").options).map((option) => option.textContent)).toEqual(["모든 달(2026년 1월부터)", "2026년 12월 · 진행 중", "2026년 11월 · 미발행 1", ...[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((month) => `2026년 ${month}월`)]);
    fireEvent.change(select("기간"), { target: { value: "2026-11" } });
    await waitFor(() => expect(search()).toBe("?month=2026-11"));
    await waitFor(() => expect(reads((params) => params.get("month") === "2026-11" && params.get("list") === "unknown")).toHaveLength(1));
    await waitFor(() => expect(names()).toEqual(["들녘농원"]));
    expect(textOf(card(/세금계산서 미수취/))).toContain("공급사 1곳800,000원");
    // 11월은 모르는 출금·대조에서 뺀 출금·고친 출금이 없어 그 칸이 없음
    expect(screen.queryByText(/누구에게 보낸 돈인지 모르는 출금/)).toBeNull();
    expect(document.querySelector(".prc-loose")).toBeNull();
    fireEvent.change(select("기간"), { target: { value: "all" } });
    await waitFor(() => expect(search()).toBe(""));
  });

  it("누구에게 보낸 돈인지 모르는 출금: 공급사 정하기(비슷한 공급사 · 같은 받는 분 다음에도) · 공급사 지급 아님(이번만) · 공급사 지급 아님 목록(list=ignored) → 원래대로 · 규칙 풀기", async () => {
    stubApi((url, method) => {
      if (url.pathname === `${API}/decide` && method === "POST") return json({ id: "x", decision: "supplier", remembered: true, autoConfirmed: 0 });
      return routes()(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    const head = screen.getByRole("button", { name: /누구에게 보낸 돈인지 모르는 출금 2건 · 2,410,000원/ });
    expect(head.getAttribute("aria-expanded")).toBe("false");
    // 카드를 누르면 펼쳐짐
    fireEvent.click(card(/누구에게 보낸 돈인지 모름/));
    expect(head.getAttribute("aria-expanded")).toBe("true");
    const kim = screen.getByText("김바다").closest("li") as HTMLElement;
    expect(within(kim).getByText(/이름이 비슷한 공급사: 바다상회/)).toBeTruthy();
    fireEvent.click(within(kim).getByRole("button", { name: "공급사 정하기" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("combobox") as HTMLSelectElement).value).toBe("바다상회");
    expect((within(dialog).getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(1));
    expect(callsTo("/decide", "POST")[0].body).toEqual({ id: "acct|R7", decision: "supplier", supplierName: "바다상회", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("바다상회에 보낸 돈으로 정했어요 — 같은 받는 분의 다음 출금도 이 공급사로."));
    await waitFor(() => expect(reads((params) => params.get("list") === "unknown").length).toBe(2));

    fireEvent.click(within(screen.getByText("건물임대료 · 12월분 · 인터넷").closest("li") as HTMLElement).getByRole("button", { name: "공급사 정하기" }));
    const second = await screen.findByRole("dialog");
    expect((within(second).getByRole("button", { name: "저장" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(second).getByRole("radio", { name: /공급사 지급 아님/ }));
    fireEvent.click(within(second).getByRole("checkbox"));
    fireEvent.click(within(second).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(2));
    expect(callsTo("/decide", "POST")[1].body).toEqual({ id: "acct|R2", decision: "ignore", remember: false });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 공급사 지급 아님 목록: 고를 때 읽음 · 원래대로(직접 정함) · 규칙 풀기(같은 받는 분 규칙)
    fireEvent.click(screen.getByRole("button", { name: "공급사 지급 아님 2" }));
    await waitFor(() => expect(reads((params) => params.get("list") === "ignored")).toHaveLength(1));
    const cardRow = (await screen.findByText("카드대금")).closest("li") as HTMLElement;
    expect(textOf(cardRow)).toContain("직접 정함");
    fireEvent.click(within(cardRow).getByRole("button", { name: "고치기" }));
    let dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: /원래대로/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(3));
    expect(callsTo("/decide", "POST")[2].body).toEqual({ id: "acct|R6", decision: "clear" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 정한 뒤 표를 새로 읽으면 공급사 지급 아님 목록도 새로
    await waitFor(() => expect(reads((params) => params.get("list") === "ignored").length).toBeGreaterThanOrEqual(2));
    fireEvent.click(within((await screen.findByText("건물 임대료 · 1월분")).closest("li") as HTMLElement).getByRole("button", { name: "고치기" }));
    dialog2 = await screen.findByRole("dialog");
    fireEvent.click(within(dialog2).getByRole("button", { name: /규칙 풀기/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(4));
    expect(callsTo("/decide", "POST")[3].body).toEqual({ id: "acct|R8", decision: "clear", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요."));
  });

  it("펼친 줄의 출금 '고치기'(잘못 짝지어진 출금) → 정하기 창 · 저장하면 표와 펼친 칸을 새로 읽음", async () => {
    stubApi((url, method) => {
      if (url.pathname === `${API}/decide` && method === "POST") return json({ id: "x", decision: "ignore", remembered: false, autoConfirmed: 0 });
      return routes()(url);
    });
    renderPage("/admin/purchaseReconcile?supplier=들녘농원");
    const detail = await screen.findByLabelText("들녘농원 출금과 세금계산서");
    const row = (await within(detail).findByText("들녘농원", { selector: "strong" })).closest("li") as HTMLElement;
    expect(textOf(row.querySelector(".prc-d-inv"))).toContain("미발행12월 10일 기한이 지났어요 — 공급사에 발행을 요청해 주세요");
    fireEvent.click(within(row).getByRole("button", { name: "고치기" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /공급사 지급 아님/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(1));
    expect(callsTo("/decide", "POST")[0].body).toEqual({ id: "acct|R5", decision: "ignore", remember: false });
    await waitFor(() => expect(reads((params) => params.get("supplier") === "들녘농원").length).toBeGreaterThanOrEqual(2));
  });

  it("30분 넘게 안 가져왔으면 화면을 열 때 한 번 저절로 가져오기(알림 없음) · 다시 읽은 뒤에는 가져오지 않음", async () => {
    let stale = true;
    stubApi((url, method) => {
      if (url.pathname === `${API}/sync` && method === "POST") {
        stale = false;
        return json({ ...SYNC, autoConfirmed: 2 });
      }
      return routes({ summary: viewOf({ stale }) })(url);
    });
    renderPage();
    await waitFor(() => expect(callsTo("/sync", "POST")).toHaveLength(1));
    expect(callsTo("/sync", "POST")[0].body).toEqual({ trigger: "view" });
    await waitFor(() => expect(callsTo("").length).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(callsTo("/sync", "POST")).toHaveLength(1);
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("지금 가져오기 · 마지막 가져온 때 · 통장 출금을 못 가져오면 맨 위 안내와 '바로빌에서 계좌 등록'(바로빌 화면 새 창)", async () => {
    const bankError = { ok: false, error: "바로빌에 등록된 계좌가 없어요.", rows: 0, from: "2026-11-01", to: "2026-12-14", partial: false, accounts: [] };
    let failing = false;
    let withDeposits = false;
    stubApi((url, method) => {
      if (url.pathname === `${API}/sync` && method === "POST") return json(failing ? { ...SYNC, bank: bankError } : withDeposits ? { ...SYNC, bank: { ...SYNC.bank, deposits: 3 } } : SYNC);
      if (url.pathname === `${API}/barobill-url` && method === "POST") return json({ page: "bank", url: "https://www.barobill.co.kr/bank?token=abc", env: "live" });
      return routes({ summary: viewOf(failing ? { sync: { ...SYNC, bank: bankError } } : {}) })(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(textOf(document.querySelector(".prc-sync small"))).toBe("마지막 12월 14일 오후 12:00");
    expect(document.querySelector(".prc-notices")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("통장 출금 8건 · 세금계산서 6장을 가져와 대조했어요."));
    expect(callsTo("/sync", "POST")[0].body).toEqual({ trigger: "admin" });
    // 2026-12-17부터 바로빌 입금도 가져옴 — 알림에 입금 수(예전 서버 응답에는 없어 위처럼)
    withDeposits = true;
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("통장 출금 8건 · 입금 3건 · 세금계산서 6장을 가져와 대조했어요."));
    withDeposits = false;

    failing = true;
    fireEvent.click(screen.getByRole("button", { name: "지금 가져오기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("통장 출금을 가져오지 못했어요. 맨 위 안내를 확인해 주세요."));
    expect(await screen.findByText(/통장 출금: 바로빌에 등록된 계좌가 없어요/)).toBeTruthy();
    const fakeWindow = { document: { title: "", body: { textContent: "" } }, closed: false, location: { href: "" }, opener: {} as unknown, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockImplementation(() => fakeWindow as unknown as Window);
    const notices = document.querySelector(".prc-notices") as HTMLElement;
    fireEvent.click(within(notices).getByRole("button", { name: /바로빌에서 계좌 등록/ }));
    await waitFor(() => expect(fakeWindow.location.href).toBe("https://www.barobill.co.kr/bank?token=abc"));
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(callsTo("/barobill-url", "POST")[0].body).toEqual({ page: "bank" });
    expect(fakeWindow.opener).toBeNull();
  });

  it("바로빌 준비 안 됨: 까닭 · 지금 가져오기 막음 · 045 표가 없는 DB는 안내만 · 출금이 하나도 없으면 빈 표 안내", async () => {
    stubApi(routes({ summary: viewOf({ barobill: { ready: false, problem: "세금계산서 메뉴의 '바로빌 연결' 칸에서 두고홀딩스 바로빌 아이디를 먼저 넣어 주세요." } }) }));
    renderPage();
    expect(await screen.findByText(/바로빌 아이디를 먼저 넣어 주세요/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "지금 가져오기" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(document.querySelector(".prc-notices") as HTMLElement).getByRole("link", { name: "세금계산서 메뉴" }).getAttribute("href")).toBe("/admin/taxInvoices");
    cleanup();

    stubApi(routes({ summary: viewOf({ ready: false, withdrawals: [], months: [], bySupplier: [] }) }));
    renderPage();
    expect(await screen.findByText(/운영 배포 뒤에 쓸 수 있어요/)).toBeTruthy();
    expect(screen.queryByRole("list", { name: "공급사마다 보낸 돈과 받은 세금계산서" })).toBeNull();
    cleanup();

    stubApi(routes({ summary: viewOf({ hasBankData: false, bankFrom: null, sync: { ...SYNC, bank: { ...SYNC.bank, rows: 0, accounts: [] } }, withdrawals: [], withdrawalsTotal: 0, bySupplier: [], months: MONTHS.map((row) => ({ ...row, unknown: amount(0, 0), ignored: amount(0, 0) })) }) }));
    renderPage();
    expect(await screen.findByText(/아직 가져온 통장 출금도 없어요 — 바로빌 계좌조회에 하나은행 계좌를 등록하면/)).toBeTruthy();
    expect(screen.getByText(/공급사에 보낼 때 쓰는 하나은행 계좌를 등록해 주세요/)).toBeTruthy();
    expect(textOf(card(/세금계산서 미수취/))).toContain("0원");
  });
  // 2026-12-15: 바로빌 계좌조회를 오늘 등록 — 통장 출금은 12월 15일부터라 그 전 지급은 공급사 정산 입금 기록으로 셈
  it("통장 내역 전 지급(바로빌 계좌조회를 12월 15일에 등록): 보낸 돈 칸 '지급 기록 N건' · 펼친 칸 '지급 기록 · 통장 내역 전' · 파란 알림", async () => {
    const lateMonths = [
      { ...MONTHS[0], withdrawals: amount(1, 1_200_000), sent: amount(3, 2_700_000), fromPayouts: amount(2, 1_500_000), unknown: amount(0, 0), ignored: amount(0, 0) },
      { ...MONTHS[1], withdrawals: amount(0, 0), fromPayouts: amount(1, 800_000) }
    ];
    const lateRows = [
      supplierRow("들녘농원", "777-81-00006", "missing", 800_000, 0, { deadline: "2026-12-10", fromPayouts: amount(1, 800_000) }),
      supplierRow("구름유통", "666-81-00005", "waiting", 900_000, 0, { deadline: "2027-01-10", fromPayouts: amount(1, 900_000) }),
      supplierRow("봄날농원", "220-81-00001", "received", 1_800_000, 1_800_000, { sent: amount(2, 1_800_000), fromPayouts: amount(1, 600_000) })
    ];
    const spring = withdrawal({ id: "acct|R9", date: "2026-12-15", time: "10:00", text: "봄날농원 · 인터넷", amount: 1_200_000, supplierName: "봄날농원", payouts: [payout("봄날농원", 1_200_000, "2026-12-15", "2026-12-07", "2026-12-13")], invoice: received(1_200_000, "20261213-41000000-00000009"), received: 1_200_000 });
    const recordOf = (name: string, value: number, paidOn: string, start: string, end: string, invoice: Record<string, unknown>) => ({ ...payout(name, value, paidOn, start, end), kind: "weekly", period: start, invoice, noBusinessNumber: false });
    const fieldRecord = recordOf("들녘농원", 800_000, "2026-11-30", "2026-11-01", "2026-11-30", { status: "missing", how: null, expected: 800_000, received: 0, deadline: "2026-12-10", invoices: [] });
    const springRecord = recordOf("봄날농원", 600_000, "2026-12-01", "2026-11-23", "2026-11-29", received(600_000, "20261129-41000000-00000003"));
    const base = { bankFrom: "2026-12-15", months: lateMonths, bySupplier: lateRows, withdrawals: [], withdrawalsTotal: 0 };
    stubApi((url) => {
      if (url.pathname !== API) return undefined;
      const name = url.searchParams.get("supplier");
      if (name === "들녘농원") return json(viewOf({ ...base, list: "all", supplier: name, payoutsBeforeBank: [fieldRecord] }));
      if (name === "봄날농원") return json(viewOf({ ...base, list: "all", supplier: name, withdrawals: [spring], withdrawalsTotal: 1, payoutsBeforeBank: [springRecord] }));
      return json(viewOf(base));
    });
    renderPage();
    await waitFor(() => expect(names()).toEqual(["들녘농원", "구름유통"]));
    // 보낸 돈 칸: 지급 기록으로만 · 통장 출금 + 지급 기록
    expect(textOf(lineOf("들녘농원").querySelector(".prc-c-sent"))).toBe("보낸 돈800,000원지급 기록 1건");
    fireEvent.click(tab("전체"));
    expect(textOf(lineOf("봄날농원").querySelector(".prc-c-sent"))).toBe("보낸 돈1,800,000원출금 1건 · 지급 기록 1건");
    // 파란 알림(문제 아님 — 바로빌 버튼 없음) · 그 전 통장 출금은 '예전 내역 올리기'(2026-12-15 네 번째 요청)
    const note = document.querySelector('[data-notice="bank-from"]') as HTMLElement;
    expect(note.className).toContain("is-info");
    expect(textOf(note)).toBe("통장 출금은 12월 15일부터 있어요 — 바로빌에서 받은 가장 이른 출금이에요(대조는 1월 1일부터). 그때까지 공급사에 보낸 돈 3건은 공급사 정산의 입금 기록으로 셌어요. 그 뒤 지급부터 통장 출금과 맞춰요. 그 전 통장 출금은 '예전 내역 올리기'로 은행 거래내역 엑셀을 올리면 들어가요. 예전 내역 올리기");
    expect(within(note).getAllByRole("button").map(textOf)).toEqual(["예전 내역 올리기"]);
    // 세금계산서 미수취 카드에 지급 기록으로 센 돈도 들어감
    expect(textOf(card(/세금계산서 미수취/))).toContain("공급사 2곳1,700,000원");

    // 펼친 칸: 지급 기록만
    fireEvent.click(lineOf("들녘농원"));
    const field = await screen.findByLabelText("들녘농원 출금과 세금계산서");
    const record = (await within(field).findByText("지급 기록 · 통장 내역 전")).closest("li") as HTMLElement;
    expect(textOf(field.querySelector("h4"))).toBe("보낸 돈 지급 기록 1건 · 통장 출금은 12월 15일부터");
    expect(record.className).toContain("is-before-bank");
    expect(textOf(record.querySelector(".prc-d-when"))).toBe("11.30입금 기록");
    expect(within(record).getByText("11.1~11.30 판매분 · 통장 출금은 12월 15일부터 있어 공급사 정산 입금 기록으로 셌어요")).toBeTruthy();
    expect(textOf(record.querySelector(".prc-d-amount"))).toBe("800,000원보낸 돈");
    expect(textOf(record.querySelector(".prc-d-inv"))).toContain("미발행");
    expect(within(field).queryByText("통장 출금에서 못 찾은 지급")).toBeNull();

    // 펼친 칸: 통장 출금 + 지급 기록
    fireEvent.click(lineOf("봄날농원"));
    const springDetail = await screen.findByLabelText("봄날농원 출금과 세금계산서");
    await within(springDetail).findByText("봄날농원 · 인터넷");
    expect(textOf(springDetail.querySelector("h4"))).toBe("보낸 돈 통장 출금 1건 · 지급 기록 1건 · 통장 출금은 12월 15일부터");
    const rows = Array.from(springDetail.querySelectorAll(".prc-d-list > li"));
    expect(rows.map((row) => row.classList.contains("is-before-bank"))).toEqual([false, true]);
    expect(textOf(rows[1].querySelector(".prc-d-inv"))).toContain("받음");
  });

  it("계좌는 바로빌에 등록됐는데 아직 출금이 없음 · 받은 세금계산서를 아직 한 장도 못 가져옴 → 파란 알림(계좌 끝자리) · 주황 알림 · 바로빌 홈택스 신청 창", async () => {
    const recordMonths = [
      { ...MONTHS[0], withdrawals: amount(0, 0), sent: amount(3, 2_400_000), fromPayouts: amount(3, 2_400_000), received: 0, diff: -2_400_000, unknown: amount(0, 0), ignored: amount(0, 0), invoices: { count: 0, amount: 0, unmatched: amount(0, 0) } },
      { ...MONTHS[1], withdrawals: amount(0, 0), fromPayouts: amount(1, 800_000) }
    ];
    const recordRows = [supplierRow("들녘농원", "777-81-00006", "missing", 800_000, 0, { deadline: "2026-12-10", fromPayouts: amount(1, 800_000) })];
    const fieldRecord = { ...payout("들녘농원", 800_000, "2026-11-30", "2026-11-01", "2026-11-30"), kind: "monthly", period: "2026-11", invoice: { status: "missing", how: null, expected: 800_000, received: 0, deadline: "2026-12-10", invoices: [] }, noBusinessNumber: false };
    const base = {
      hasBankData: false,
      bankFrom: null,
      hasInvoiceData: false,
      sync: { ...SYNC, bank: { ...SYNC.bank, rows: 0 }, invoices: { ...SYNC.invoices, rows: 0 } },
      months: recordMonths,
      bySupplier: recordRows,
      withdrawals: [],
      withdrawalsTotal: 0
    };
    stubApi((url, method) => {
      if (url.pathname === `${API}/barobill-url` && method === "POST") return json({ page: "hometax", url: "https://www.barobill.co.kr/hometax?token=xyz", env: "live" });
      if (url.pathname !== API) return undefined;
      const name = url.searchParams.get("supplier");
      if (name) return json(viewOf({ ...base, list: "all", supplier: name, payoutsBeforeBank: [fieldRecord] }));
      return json(viewOf(base));
    });
    renderPage();
    await waitFor(() => expect(names()).toEqual(["들녘농원"]));
    expect(textOf(lineOf("들녘농원").querySelector(".prc-c-sent"))).toBe("보낸 돈800,000원지급 기록 1건");
    const bankNote = document.querySelector('[data-notice="bank-new"]') as HTMLElement;
    expect(bankNote.className).toContain("is-info");
    expect(textOf(bankNote.querySelector("span"))).toBe("바로빌 계좌조회에 하나은행(끝자리 1234) 계좌가 등록돼 있어요. 아직 가져온 출금이 없어요 — 바로빌이 모은 출금은 매일 아침 8시(이 화면을 열 때는 30분마다) 가져와요. 그때까지 공급사에 보낸 돈 4건은 공급사 정산의 입금 기록으로 셌어요.");
    expect(within(bankNote).getByRole("button", { name: /바로빌 계좌 보기/ })).toBeTruthy();
    expect(document.querySelector('[data-notice="bank-empty"]')).toBeNull();
    const invoiceNote = document.querySelector('[data-notice="hometax-empty"]') as HTMLElement;
    expect(invoiceNote.className).not.toContain("is-info");
    expect(textOf(invoiceNote.querySelector("span"))).toContain("받은 세금계산서를 아직 한 장도 가져오지 못했어요.");
    expect(textOf(invoiceNote.querySelector("span"))).toContain("그 전까지 '미발행'·'기다리는 중'은 아직 확인 전이에요.");
    const fakeWindow = { document: { title: "", body: { textContent: "" } }, closed: false, location: { href: "" }, opener: {} as unknown, close: vi.fn() };
    vi.spyOn(window, "open").mockImplementation(() => fakeWindow as unknown as Window);
    fireEvent.click(within(invoiceNote).getByRole("button", { name: /바로빌 홈택스 신청 보기/ }));
    await waitFor(() => expect(fakeWindow.location.href).toBe("https://www.barobill.co.kr/hometax?token=xyz"));
    expect(callsTo("/barobill-url", "POST")[0].body).toEqual({ page: "hometax" });

    // 펼친 칸: 통장 출금이 아직 없어 지급 기록으로
    fireEvent.click(lineOf("들녘농원"));
    const field = await screen.findByLabelText("들녘농원 출금과 세금계산서");
    await within(field).findByText("지급 기록 · 통장 내역 전");
    expect(textOf(field.querySelector("h4"))).toBe("보낸 돈 지급 기록 1건 · 통장 출금은 아직 없음");
    expect(within(field).getByText("11.1~11.30 판매분 · 통장 출금을 아직 가져오지 않아 공급사 정산 입금 기록으로 셌어요")).toBeTruthy();
  });
});

describe("출금 대조 2차(2026-12-15 두 번째 요청): 매출처(위탁셀러) 환불 · 고친 출금 · 되돌리기 · 8월부터", () => {
  const decideJson = (body: Record<string, unknown> | undefined, action: string | null = "act-1") => json({ id: body?.id, decision: body?.decision, supplierName: body?.supplierName ?? null, remembered: Boolean(body?.remember), autoConfirmed: 0, action });
  const looseTab = (label: string) => within(screen.getByRole("group", { name: "출금 고르기" })).getAllByRole("button").find((button) => textOf(button).startsWith(label)) as HTMLButtonElement;

  it("출금 정하기 창: 공급사에 보낸 돈 · 매출처(위탁셀러) 환불 · 공급사 지급 아님 → 환불로 저장(refund) · 알림의 '되돌리기'(undo) → 다시 읽음 · 되돌릴 수 없으면 까닭 한 번", async () => {
    let undoOk = true;
    stubApi((url, method, body) => {
      if (url.pathname === `${API}/decide` && method === "POST") return decideJson(body);
      if (url.pathname === `${API}/undo` && method === "POST") return undoOk ? json({ id: "acct|R7", autoConfirmed: 0 }) : json({ message: "그 뒤에 이 출금을 다시 고쳐서 되돌리지 않았어요. 새로 읽어 확인해 주세요." }, 409);
      return routes()(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    fireEvent.click(card(/누구에게 보낸 돈인지 모름/));
    fireEvent.click(within(screen.getByText("김바다").closest("li") as HTMLElement).getByRole("button", { name: "공급사 정하기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getAllByRole("radio").map((radio) => radio.closest("label")?.querySelector("b")?.textContent)).toEqual(["공급사에 보낸 돈", "매출처(위탁셀러) 환불", "공급사 지급 아님"]);
    fireEvent.click(within(dialog).getByRole("radio", { name: /매출처\(위탁셀러\) 환불/ }));
    expect(textOf(within(dialog).getByRole("radio", { name: /매출처\(위탁셀러\) 환불/ }).closest("label"))).toContain("공급사 세금계산서를 받지 않아요");
    // 공급사 고르기는 숨고 바로 저장할 수 있음
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "저장" }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(1));
    expect(callsTo("/decide", "POST")[0].body).toEqual({ id: "acct|R7", decision: "refund", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledTimes(1));
    const [message, options] = toastMock.success.mock.calls[0] as unknown as [string, { duration: number; action: { label: string; onClick: () => void } }];
    expect(message).toBe("매출처(위탁셀러) 환불로 정했어요 — 공급사 세금계산서를 받지 않아요 · 같은 받는 분의 다음 출금도.");
    expect(options.duration).toBe(10_000);
    expect(options.action.label).toBe("되돌리기");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const before = reads((params) => params.get("list") === "unknown").length;
    options.action.onClick();
    await waitFor(() => expect(callsTo("/undo", "POST")).toHaveLength(1));
    expect(callsTo("/undo", "POST")[0].body).toEqual({ action: "act-1" });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("되돌렸어요. 고치기 전으로 다시 대조해요."));
    await waitFor(() => expect(reads((params) => params.get("list") === "unknown").length).toBeGreaterThan(before));
    undoOk = false;
    options.action.onClick();
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("그 뒤에 이 출금을 다시 고쳐서 되돌리지 않았어요. 새로 읽어 확인해 주세요."));
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });

  it("출금 칸 탭: 모름 · 공급사 지급 아님 · 매출처 환불(list=refund) · 고친 출금(list=decided — 무엇으로·누가·언제 · 원래대로: 규칙이 걸린 출금은 규칙도 풀기)", async () => {
    stubApi((url, method, body) => {
      if (url.pathname === `${API}/decide` && method === "POST") return decideJson(body, null);
      if (url.pathname !== API) return undefined;
      if (url.searchParams.get("list") === "unknown") return json(viewOf({ months: MONTHS.map((row, index) => (index === 0 ? { ...row, refunds: amount(1, 35_000) } : row)), totals: { ...viewOf().totals, refunds: 1, decided: 4 } }));
      return routes()(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    fireEvent.click(card(/누구에게 보낸 돈인지 모름/));
    expect(within(screen.getByRole("group", { name: "출금 고르기" })).getAllByRole("button").map(textOf)).toEqual(["모름 2", "공급사 지급 아님 2", "매출처 환불 1", "고친 출금 4"]);

    // 매출처 환불: 고를 때 읽음
    fireEvent.click(looseTab("매출처 환불"));
    await waitFor(() => expect(reads((params) => params.get("list") === "refund")).toHaveLength(1));
    const refundRow = (await screen.findByText("나도건강 · 환불")).closest("li") as HTMLElement;
    expect(refundRow.className).toContain("is-refund");
    expect(textOf(refundRow)).toContain("직접 정함");

    // 고친 출금: 최근 고친 것부터 · 무엇으로(칩) · 누가·언제 · 규칙이 걸린 출금은 같이 풀리는 수
    fireEvent.click(looseTab("고친 출금"));
    await waitFor(() => expect(reads((params) => params.get("list") === "decided")).toHaveLength(1));
    await screen.findByText(/잘못 고쳤으면/);
    const fixed = Array.from(document.querySelectorAll(".prc-loose-row.is-fixed")) as HTMLElement[];
    expect(fixed.map((row) => textOf(row.querySelector(".prc-fixed-as")))).toEqual([
      "바다상회에 보낸 돈직접 정함 · 12월 14일 오전 10:10 · lee@doogo.test",
      "매출처(위탁셀러) 환불직접 정함 · 12월 13일 오전 11:30 · lee@doogo.test",
      "공급사 지급 아님같은 받는 분 규칙 · 12월 12일 오전 10:00 · kim@doogo.test",
      "공급사 지급 아님직접 정함 · 12월 11일 오후 2:00 · kim@doogo.test"
    ]);
    expect(fixed.map((row) => Array.from(row.classList).filter((name) => ["is-supplier", "is-refund", "is-ignored"].includes(name)))).toEqual([["is-supplier"], ["is-refund"], ["is-ignored"], ["is-ignored"]]);
    expect(textOf(fixed[2].querySelector(".prc-fixed-note"))).toBe("원래대로 하면 같은 받는 분 규칙도 풀려요 — 이 받는 분 다른 출금 1건도 다시 저절로 대조해요");
    expect(fixed[3].querySelector(".prc-fixed-note")).toBeNull();

    // 원래대로: 직접 정한 것만 → clear · 규칙으로 정해진 것 → 규칙도 풂
    fireEvent.click(within(fixed[3]).getByRole("button", { name: /원래대로/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(1));
    expect(callsTo("/decide", "POST")[0].body).toEqual({ id: "acct|R6", decision: "clear" });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("원래대로 되돌렸어요. 다시 저절로 대조해요."));
    // 정한 뒤 표와 고친 출금 목록을 새로 읽음
    await waitFor(() => expect(reads((params) => params.get("list") === "decided").length).toBeGreaterThanOrEqual(2));
    const again = Array.from(document.querySelectorAll(".prc-loose-row.is-fixed")) as HTMLElement[];
    fireEvent.click(within(again[2]).getByRole("button", { name: /원래대로/ }));
    await waitFor(() => expect(callsTo("/decide", "POST")).toHaveLength(2));
    expect(callsTo("/decide", "POST")[1].body).toEqual({ id: "acct|R8", decision: "clear", remember: true });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("같은 받는 분 규칙을 풀었어요. 다시 저절로 대조해요."));
    // 고치기: 정하기 창은 지금 정한 것부터(매출처 환불)
    fireEvent.click(within(again[1]).getByRole("button", { name: "고치기" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("radio", { name: /매출처\(위탁셀러\) 환불/ }) as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).getByRole("button", { name: /원래대로/ })).toBeTruthy();
  });

  it("바로빌이 준 가장 이른 출금이 1월 1일보다 늦으면 파란 알림(대조는 1월 1일부터) + 예전 내역 올리기 · 1월 초부터 있으면 알림 없음", async () => {
    stubApi(routes({ summary: viewOf({ bankFrom: "2026-11-30" }) }));
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    const note = document.querySelector('[data-notice="bank-from"]') as HTMLElement;
    expect(note.className).toContain("is-info");
    expect(textOf(note)).toBe("통장 출금은 11월 30일부터 있어요 — 바로빌에서 받은 가장 이른 출금이에요(대조는 1월 1일부터). 그 전 통장 출금은 '예전 내역 올리기'로 은행 거래내역 엑셀을 올리면 들어가요. 예전 내역 올리기");
    cleanup();

    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(document.querySelector('[data-notice="bank-from"]')).toBeNull();
    expect(Array.from(select("기간").options)[0].textContent).toBe("모든 달(2026년 1월부터)");
  });
});


// 2026-12-15 세 번째 요청("월별로 대조 — 8월에는 이렇게 보냈고 세금계산서 이렇게 받았는데, 해당 월에 세금계산서를 받았는지 안 받았는지
// 월별로 정리 · 지금은 기간 고르기 안에만 있어서 위에 따로 월별로"): 숫자 카드 위 '달마다 대조' 줄
describe("출금 대조 — 달마다 대조 줄(2026-12-15 세 번째 요청)", () => {
  const strip = () => screen.getByRole("group", { name: "달 고르기" });
  const column = (month: string) => strip().querySelector<HTMLButtonElement>(`.prc-m-col[data-month="${month}"]`)!;
  const cell = (month: string, name: string) => textOf(column(month).querySelector(`.prc-m-${name}`));
  const allButton = () => within(strip()).getByRole("button", { name: /^모든 달/ });

  it("숫자 카드 위에 1월 → 이번 달(왼쪽부터) · 달마다 보낸 돈 · 받은 세금계산서(받은 몫 막대) · 세금계산서 미수취 · 모르는 출금 · 세금계산서 상태", async () => {
    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toEqual(["들녘농원", "산들농장", "구름유통"]));
    expect(strip().compareDocumentPosition(document.querySelector(".prc-cards")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("heading", { name: "달마다 대조" })).toBeTruthy();
    expect(Array.from(strip().querySelectorAll(".prc-m-col")).map((item) => item.getAttribute("data-month"))).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((month) => `2026-${month}`));
    // 12월(진행 중): 산들농장 50,000원 덜 받음 + 구름유통 기다리는 중 → 세금계산서 미수취 250,000원 · 가장 나쁜 상태 금액 다름
    expect(cell("2026-12", "head")).toBe("12월2026년 · 진행 중");
    expect(cell("2026-12", "sent")).toBe("보낸 돈2,400,000원출금 3건");
    expect(cell("2026-12", "got")).toBe("받은 세금계산서2,150,000원");
    // 받은 몫 = (보낸 돈 − 세금계산서 미수취) ÷ 보낸 돈 — 더 받은 공급사가 덜 받은 공급사를 채우지 않게 공급사마다 센 세금계산서 미수취로
    expect((column("2026-12").querySelector(".prc-m-bar > span") as HTMLElement).style.width).toBe(`${((2_400_000 - 250_000) / 2_400_000) * 100}%`);
    expect(column("2026-12").querySelector(".prc-m-bar")!.className).toBe("prc-m-bar is-short");
    expect(cell("2026-12", "owed")).toBe("세금계산서 미수취250,000원1월 10일까지");
    expect(cell("2026-12", "unknown")).toBe("모르는 출금2건2,410,000원");
    expect(cell("2026-12", "state")).toBe("세금계산서금액 다름확인할 것 2곳");
    expect(column("2026-12").className).toContain("is-partial");
    // 11월: 들녘농원 미발행 → 빨강
    expect(cell("2026-11", "head")).toBe("11월2026년");
    expect(cell("2026-11", "owed")).toBe("세금계산서 미수취800,000원기한 지남 800,000원");
    expect(column("2026-11").querySelector(".prc-m-bar")!.className).toBe("prc-m-bar is-late");
    expect(cell("2026-11", "unknown")).toBe("모르는 출금–");
    expect(cell("2026-11", "state")).toBe("세금계산서미발행확인할 것 1곳");
    expect(column("2026-11").className).toContain("is-missing");
    // 1월(대조 시작 달): 보낸 돈 없음
    expect(cell("2026-01", "sent")).toBe("보낸 돈0원");
    expect(cell("2026-01", "owed")).toBe("세금계산서 미수취–");
    expect(cell("2026-01", "state")).toBe("세금계산서보낸 돈 없음");
    expect(column("2026-01").className).toContain("is-none");
    // 처음은 모든 달 · 달마다 세금계산서 미수취 합(250,000 + 800,000)이 모든 달 숫자 카드와 같아 안내 없음
    expect(allButton().getAttribute("aria-pressed")).toBe("true");
    expect(strip().querySelectorAll('.prc-m-col[aria-pressed="true"]')).toHaveLength(0);
    expect(textOf(card(/세금계산서 미수취/))).toContain("1,050,000원");
    expect(document.querySelector(".prc-months-note")).toBeNull();
  });

  it("모두 받은 달은 '다 받음'·'N곳 모두 받음' · 금액만 다른 달은 '일부만 받음' · 통장 내역 전 달은 '통장 출금 M.D부터' · 모르는 출금이 없으면 그 줄 없음", async () => {
    const months = MONTHS.map((row) => (row.month === "2026-12"
      ? { ...row, received: 2_400_000, diff: 0, statuses: statuses([0, 0], [0, 0], [0, 0], [3, 2_400_000]), supplierCounts: supplierCounts([0, 0, 0, 3], [0, 0], [0, 0]), unknown: amount(0, 0) }
      // 11월: 세금계산서는 왔는데 30,000원 덜 옴(금액 다름 — 기다리는 것이 없어 기한 대신 '일부만 받음') · 더 받은 공급사가 있어도 막대는 세금계산서 미수취만큼 비움
      : row.month === "2026-11"
        ? { ...row, received: 1_100_000, diff: 300_000, statuses: statuses([0, 0], [2, 800_000], [0, 0], [0, 0]), supplierCounts: supplierCounts([0, 2, 0, 0], [1, 30_000], [0, 0]), deadline: null }
        : row));
    stubApi(routes({ summary: viewOf({ months, bankFrom: "2026-09-02" }) }));
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(cell("2026-12", "owed")).toBe("세금계산서 미수취0원다 받음");
    expect(cell("2026-12", "state")).toBe("세금계산서받음3곳 모두 받음");
    expect(column("2026-12").className).toContain("is-received");
    expect(column("2026-12").querySelector(".prc-m-bar")!.className).toBe("prc-m-bar");
    expect(cell("2026-11", "owed")).toBe("세금계산서 미수취30,000원일부만 받음");
    expect(cell("2026-11", "state")).toBe("세금계산서금액 다름확인할 것 2곳");
    expect((column("2026-11").querySelector(".prc-m-bar > span") as HTMLElement).style.width).toBe(`${((800_000 - 30_000) / 800_000) * 100}%`);
    expect(cell("2026-08", "sent")).toBe("보낸 돈0원통장 출금 9.2부터");
    expect(cell("2026-01", "sent")).toBe("보낸 돈0원통장 출금 9.2부터");
    expect(cell("2026-09", "sent")).toBe("보낸 돈0원");
    expect(strip().querySelector(".prc-m-unknown")).toBeNull();
    expect(strip().className).not.toContain("has-unknown");
  });

  it("달 칸을 누르면 그 달(?month=) — 아래 숫자 카드가 그 달 칸과 같음 · 같은 달을 다시 누르거나 '모든 달'이면 모든 달 · 기간 고르기와 함께 움직임", async () => {
    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toEqual(["들녘농원", "산들농장", "구름유통"]));
    fireEvent.click(column("2026-11"));
    await waitFor(() => expect(search()).toBe("?month=2026-11"));
    await waitFor(() => expect(names()).toEqual(["들녘농원"]));
    expect(column("2026-11").getAttribute("aria-pressed")).toBe("true");
    expect(column("2026-11").className).toContain("is-on");
    expect(allButton().getAttribute("aria-pressed")).toBe("false");
    expect(select("기간").value).toBe("2026-11");
    // 그 달 칸 = 숫자 카드(세금계산서 미수취 800,000원 · 기한 지남 800,000원)
    expect(textOf(card(/세금계산서 미수취/))).toContain("공급사 1곳800,000원");
    expect(textOf(card(/기한 지남/))).toContain("공급사 1곳800,000원");
    // 같은 달을 다시 누르면 모든 달
    fireEvent.click(column("2026-11"));
    await waitFor(() => expect(search()).toBe(""));
    await waitFor(() => expect(names()).toEqual(["들녘농원", "산들농장", "구름유통"]));
    expect(allButton().getAttribute("aria-pressed")).toBe("true");
    // 기간 고르기로 바꿔도 달 칸이 따라 골라짐 → '모든 달'로 돌아감
    fireEvent.change(select("기간"), { target: { value: "2026-11" } });
    await waitFor(() => expect(column("2026-11").getAttribute("aria-pressed")).toBe("true"));
    fireEvent.click(allButton());
    await waitFor(() => expect(search()).toBe(""));
    expect(select("기간").value).toBe("all");
  });

  it("공급사마다 모든 달을 합쳐 센 '모든 달' 세금계산서 미수취이 달마다 센 합보다 적으면 한 줄 안내(다른 달에 더 받은 세금계산서) · 달을 고르면 안내 없음", async () => {
    const months = MONTHS.map((row) => (row.month === "2026-12" ? { ...row, supplierCounts: supplierCounts([0, 1, 1, 2], [2, 500_000], [0, 0]) } : row));
    stubApi(routes({ summary: viewOf({ months }), november: viewOf({ month: "2026-11", months, withdrawals: [], withdrawalsTotal: 0, bySupplier: [BY_SUPPLIER[0]] }) }));
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(textOf(document.querySelector(".prc-months-note"))).toBe("달마다 센 세금계산서 미수취를 더하면 1,300,000원이에요. 아래 '모든 달' 숫자는 공급사마다 모든 달을 합쳐 세서, 다른 달에 더 받은 세금계산서만큼(250,000원) 적어요.");
    fireEvent.click(column("2026-11"));
    await waitFor(() => expect(names()).toEqual(["들녘농원"]));
    expect(document.querySelector(".prc-months-note")).toBeNull();
  });
});

// 2026-12-15 네 번째 요청("1월부터 쭉 보이게 — 그래야 정산이 정확"): 바로빌이 주지 않는 예전 통장 출금(계좌 등록 석 달 전보다 앞 · 바로빌에 없는
// 기업은행 계좌)·받은 매입 세금계산서를 엑셀·CSV로 올리는 창(purchase-reconcile-import.tsx · 서버 services/reconcile-import.ts)
describe("출금 대조 — 예전 내역 올리기(2026-12-15 네 번째 요청)", () => {
  const PREVIEW = {
    kind: "bank", applied: false, importId: null as string | null, fileRows: 5, newRows: 3, duplicates: 1,
    skipped: { deposits: 1, invalid: 1, empty: 0, sales: 0, early: 1 }, problems: [{ line: 8, text: "날짜를 읽지 못했어요(합계)" }],
    from: "2026-01-03", to: "2026-03-10", newAmount: 740_000,
    groups: [{ label: "계좌 끝 1234", count: 3, amount: 740_000 }],
    sample: [{ date: "2026-01-03", text: "봄날농원 · 상품 매입", amount: 300_000 }, { date: "2026-03-10", text: "봄날농원", amount: 220_000 }]
  };
  const RECORD = { id: "0123456789ab", kind: "bank", at: "2026-12-14T03:00:00.000Z", by: "kim@doogo.test", rows: 3, amount: 740_000, from: "2026-01-03", to: "2026-03-10", removedAt: null as string | null };
  const dialog = () => screen.getByRole("dialog");
  const pickFile = (name: string) => fireEvent.change(dialog().querySelector("#pri-file")!, { target: { files: [new File(["거래일시,출금\n"], name, { type: "text/csv" })] } });

  it("머리 '예전 내역 올리기' → 파일 고르기 → 미리보기(새로 넣을 것 · 이미 있음 · 건너뜀 · 계좌마다 · 앞 5개 · 읽지 못한 줄) → 'N건 넣기' → 대조 다시 읽기 · 올린 기록 → 지우기(되묻기)", async () => {
    let records: unknown[] = [];
    stubApi((url, method, _body, form) => {
      if (url.pathname === `${API}/imports` && method === "GET") return json(records);
      if (url.pathname === `${API}/import` && method === "POST") {
        if (form?.get("apply") !== "1") return json(PREVIEW);
        records = [RECORD];
        return json({ ...PREVIEW, applied: true, importId: RECORD.id });
      }
      if (url.pathname === `${API}/imports/${RECORD.id}/remove` && method === "POST") {
        records = [{ ...RECORD, removedAt: "2026-12-14T03:05:00.000Z" }];
        return json({ id: RECORD.id, kind: "bank", removed: 3, kept: 0 });
      }
      return routes()(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: /예전 내역 올리기/ }));
    expect(await within(dialog()).findByText("아직 올린 파일이 없어요.")).toBeTruthy();
    expect(textOf(dialog().querySelector(".pri-intro"))).toContain("약 석 달 전부터");

    pickFile("기업은행 거래내역.csv");
    const result = (await within(dialog()).findByText(/미리보기 · 통장 출금/)).closest("section") as HTMLElement;
    const sent = callsTo("/import", "POST");
    expect(sent).toHaveLength(1);
    expect((sent[0].form?.get("file") as File).name).toBe("기업은행 거래내역.csv");
    expect(sent[0].form?.get("apply")).toBeNull();
    expect(textOf(result.querySelector("header"))).toBe("미리보기 · 통장 출금1월 3일 ~ 3월 10일");
    expect(Array.from(result.querySelectorAll(".pri-nums > div")).map(textOf)).toEqual(["새로 넣을 것3건740,000원", "이미 있음1건바로빌·전에 올린 것", "파일 줄5건"]);
    expect(within(result).getByText(/^건너뜀:/).textContent).toBe("건너뜀: 입금 1줄 · 대조 시작(1월 1일) 전 1줄 · 날짜·금액을 읽지 못한 줄 1줄(합계 줄 등)");
    expect(within(within(result).getByRole("list", { name: "계좌마다" })).getAllByRole("listitem").map(textOf)).toEqual(["계좌 끝 12343건740,000원"]);
    expect(within(within(result).getByRole("list", { name: "새로 넣을 것 앞 5개" })).getAllByRole("listitem").map(textOf)).toEqual(["1월 3일봄날농원 · 상품 매입300,000원", "3월 10일봄날농원220,000원"]);
    expect(within(result).getByText(/^읽지 못한 줄 예:/).textContent).toBe("읽지 못한 줄 예: 8번째 줄 — 날짜를 읽지 못했어요(합계)");

    // 넣기 → 알림 · 대조 다시 읽기 · 올린 기록
    const readsBefore = callsTo("").length;
    fireEvent.click(within(dialog()).getByRole("button", { name: /3건 넣기/ }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("통장 출금 3건을 넣었어요."));
    expect(callsTo("/import", "POST")[1].form?.get("apply")).toBe("1");
    await waitFor(() => expect(callsTo("").length).toBeGreaterThan(readsBefore));
    expect(await within(dialog()).findByText(/넣었어요 · 통장 출금/)).toBeTruthy();
    expect(within(dialog()).getByText(/대조 화면에 바로 들어갔어요/)).toBeTruthy();
    expect(within(dialog()).queryByRole("button", { name: /건 넣기/ })).toBeNull();
    const record = (await within(dialog()).findByText("통장 출금 3건")).closest("li") as HTMLElement;
    expect(textOf(record.querySelector("small"))).toContain("1월 3일 ~ 3월 10일 · 740,000원");
    expect(textOf(record.querySelector("small"))).toContain("kim@doogo.test");

    // 지우기: 되묻고 지움
    fireEvent.click(within(record).getByRole("button", { name: "지우기" }));
    expect(within(record).getByText("이 기록으로 넣은 것을 지울까요?")).toBeTruthy();
    fireEvent.click(within(record).getByRole("button", { name: "그대로" }));
    expect(within(record).queryByText("이 기록으로 넣은 것을 지울까요?")).toBeNull();
    fireEvent.click(within(record).getByRole("button", { name: "지우기" }));
    fireEvent.click(within(record).getAllByRole("button", { name: /지우기/ }).find((button) => button.className.includes("pri-danger"))!);
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("올린 통장 출금 3건을 지웠어요."));
    expect(callsTo(`/imports/${RECORD.id}/remove`, "POST")).toHaveLength(1);
    expect(await within(dialog()).findByText(/^지움 ·/)).toBeTruthy();
  });

  it("칸 이름을 못 찾으면 까닭만(넣기 버튼 없음) · 새로 넣을 것이 없으면 '새로 넣을 것 없음'(누를 수 없음) · 통장 내역이 늦게 시작하면 알림 줄에서도 열기", async () => {
    let mode: "bad" | "none" = "bad";
    stubApi((url, method) => {
      if (url.pathname === `${API}/imports`) return json([]);
      if (url.pathname === `${API}/import` && method === "POST") {
        return mode === "bad"
          ? json({ message: "칸 이름을 찾지 못했어요. 통장 거래내역은 '거래일시 · 출금액 · 받는 분(또는 거래내용)' 칸이 있어야 해요." }, 400)
          : json({ ...PREVIEW, newRows: 0, newAmount: 0, duplicates: 4, groups: [], sample: [], problems: [] });
      }
      return routes({ summary: viewOf({ bankFrom: "2026-09-02" }) })(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    const note = document.querySelector('[data-notice="bank-from"]') as HTMLElement;
    fireEvent.click(within(note).getByRole("button", { name: /예전 내역 올리기/ }));
    await within(dialog()).findByText("아직 올린 파일이 없어요.");
    pickFile("아무거나.csv");
    expect((await within(dialog()).findByRole("alert")).textContent).toContain("칸 이름을 찾지 못했어요");
    expect(within(dialog()).queryByRole("button", { name: /넣기|새로 넣을 것 없음/ })).toBeNull();
    mode = "none";
    pickFile("기업은행 거래내역.csv");
    const button = await within(dialog()).findByRole("button", { name: "새로 넣을 것 없음" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog()).queryByRole("alert")).toBeNull();
    expect(textOf(dialog().querySelector(".pri-nums"))).toContain("이미 있음4건");
  });
});

// 2026-12-16(관리자 "홈택스에서 바로 받은 매입 세금계산서 — xls로 업로드 가능하게 · 1~6월에 아직 아무것도 안 들어간다"): 홈택스 예전 엑셀(.xls)
// 그대로 · 같은 종류 파일 여러 개를 한 번에 · 공급사 관리에 없는 세금계산서 발행처도 출금 주인으로(서버 invoiceIssuerSuppliers)
describe("출금 대조 — 홈택스 .xls · 여러 파일 · 세금계산서 발행처(2026-12-16)", () => {
  const INVOICE_PREVIEW = {
    kind: "invoices", applied: false, importId: null as string | null, fileRows: 116, newRows: 115, duplicates: 1,
    skipped: { deposits: 0, invalid: 1, empty: 0, sales: 0, early: 0 },
    problems: [{ line: 9, text: "승인번호·작성일자·공급자 사업자등록번호 중 읽지 못한 칸이 있어요", file: "매입전자세금계산서목록(1~29).xls" }],
    from: "2026-01-02", to: "2026-06-30", newAmount: 14_613_419,
    groups: [{ label: "로얄캐네디언 (123-45-67890)", count: 3, amount: 2_100_000 }],
    sample: [{ date: "2026-01-02", text: "봄날농원", amount: 300_000 }],
    files: 3,
    invoiceTypes: { taxable: 115, exempt: 0 }
  };
  const dialog = () => screen.getByRole("dialog");
  const input = () => dialog().querySelector("#pri-file") as HTMLInputElement;
  /** 홈택스 .xls처럼(앞 4바이트 OLE 표시) · size를 주면 그 크기로 보이게 */
  const xls = (name: string, size?: number) => {
    const file = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], name, { type: "application/vnd.ms-excel" });
    if (size !== undefined) Object.defineProperty(file, "size", { value: size });
    return file;
  };
  const pickFiles = (files: File[]) => fireEvent.change(input(), { target: { files } });
  const openModal = async () => {
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: /예전 내역 올리기/ }));
    await within(dialog()).findByText("아직 올린 파일이 없어요.");
  };

  it("파일 칸: .xls · 여러 개 → 한 번에 보냄(file 여러 개) · '첫 파일 외 N개' · 미리보기 '파일 N개' · 겹친 줄 · 전자계산서(면세) 없음 안내 · 읽지 못한 줄에 파일 이름 · 넣기 → 올린 기록 '파일 N개'", async () => {
    let records: unknown[] = [];
    stubApi((url, method, _body, form) => {
      if (url.pathname === `${API}/imports` && method === "GET") return json(records);
      if (url.pathname === `${API}/import` && method === "POST") {
        if (form?.get("apply") !== "1") return json(INVOICE_PREVIEW);
        records = [{ id: "0123456789ab", kind: "invoices", at: "2026-12-16T03:00:00.000Z", by: "kim@doogo.test", rows: 115, amount: 14_613_419, from: "2026-01-02", to: "2026-06-30", removedAt: null, files: 3 }];
        return json({ ...INVOICE_PREVIEW, applied: true, importId: "0123456789ab" });
      }
      return routes()(url);
    });
    await openModal();
    expect(input().multiple).toBe(true);
    expect(input().accept.split(",")).toEqual(expect.arrayContaining([".xlsx", ".xls", ".csv", "application/vnd.ms-excel"]));
    const intro = textOf(dialog().querySelector(".pri-intro"));
    expect(intro).toContain(".xls 그대로");
    expect(intro).toContain("전자계산서(면세)를 따로 내려받으니 둘 다 받아 주세요");
    expect(intro).toContain("여러 개를 한 번에 골라도 돼요(같은 종류 12개까지");

    const picked = ["매입전자세금계산서목록(1~50).xls", "매입전자세금계산서목록(1~29).xls", "매입전자세금계산서목록(1~36).xls"];
    pickFiles(picked.map((name) => xls(name)));
    const result = (await within(dialog()).findByText(/미리보기 · 매입 세금계산서/)).closest("section") as HTMLElement;
    const sent = callsTo("/import", "POST");
    expect(sent).toHaveLength(1);
    expect((sent[0].form?.getAll("file") as File[]).map((file) => file.name)).toEqual(picked);
    const label = dialog().querySelector(".pri-file") as HTMLElement;
    expect(label.textContent).toBe("매입전자세금계산서목록(1~50).xls 외 2개");
    expect(label.getAttribute("title")).toBe(picked.join("\n"));
    expect(textOf(result.querySelector("header b"))).toBe("미리보기 · 매입 세금계산서 · 파일 3개");
    expect(Array.from(result.querySelectorAll(".pri-nums > div")).map(textOf)).toEqual(["새로 넣을 것115장14,613,419원", "이미 있음1장바로빌·전에 올린 것·겹친 줄", "파일 줄116장"]);
    expect(within(result).getByRole("note").textContent).toBe("고른 파일에는 전자계산서(면세)가 없어요. 면세로 받는 곳(농산물·수산물 등)이 있으면 홈택스에서 '전자계산서' 목록도 따로 내려받아 함께 올려 주세요.");
    expect(within(result).getByText(/^읽지 못한 줄 예:/).textContent).toBe("읽지 못한 줄 예: 매입전자세금계산서목록(1~29).xls 9번째 줄 — 승인번호·작성일자·공급자 사업자등록번호 중 읽지 못한 칸이 있어요");

    fireEvent.click(within(dialog()).getByRole("button", { name: /115장 넣기/ }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("매입 세금계산서 115장을 넣었어요."));
    const applied = callsTo("/import", "POST")[1];
    expect(applied.form?.get("apply")).toBe("1");
    expect((applied.form?.getAll("file") as File[]).map((file) => file.name)).toEqual(picked);
    expect(await within(dialog()).findByText("매입 세금계산서 115장 · 파일 3개")).toBeTruthy();
    // 넣은 뒤에는 안내 대신 '넣었어요'(같은 안내가 남아 있어도 됨) · 한 파일 기록은 '파일 N개'를 붙이지 않음(아래 테스트)
    expect(within(dialog()).getByText(/넣었어요 · 매입 세금계산서 · 파일 3개/)).toBeTruthy();
  });

  it("보내기 전에 막기(서버에 보내지 않음): 13개 · 5MB 넘는 파일 · 빈 파일 · 여러 파일 합쳐서 4MB 넘음 → 까닭 · 고쳐 고르면 보냄 · 과세·면세가 다 있으면 안내 없음 · 한 파일이면 '파일 N개' 없음", async () => {
    stubApi((url, method) => {
      if (url.pathname === `${API}/imports`) return json([]);
      if (url.pathname === `${API}/import` && method === "POST") return json({ ...INVOICE_PREVIEW, files: 1, problems: [], invoiceTypes: { taxable: 50, exempt: 12 } });
      return routes()(url);
    });
    await openModal();
    const alertText = async () => (await within(dialog()).findByRole("alert")).textContent;
    pickFiles(Array.from({ length: 13 }, (_, index) => xls(`목록${index + 1}.xls`)));
    expect(await alertText()).toBe("파일은 한 번에 12개까지 고를 수 있어요(고른 파일 13개). 나눠서 올려 주세요.");
    pickFiles([xls("큰 파일.xls", 6 * 1024 * 1024)]);
    expect(await alertText()).toBe("큰 파일.xls: 파일은 5MB까지 올릴 수 있어요.");
    pickFiles([xls("빈 파일.xls", 0)]);
    expect(await alertText()).toBe("빈 파일.xls: 빈 파일이에요.");
    pickFiles([xls("가.xls", 2.5 * 1024 * 1024), xls("나.xls", 2 * 1024 * 1024)]);
    expect(await alertText()).toBe("한 번에 고른 파일이 합쳐서 4MB를 넘어요. 두세 번에 나눠서 올려 주세요.");
    expect(callsTo("/import", "POST")).toHaveLength(0);
    expect(within(dialog()).queryByRole("button", { name: /넣기/ })).toBeNull();

    pickFiles([xls("가.xls", 2.5 * 1024 * 1024)]);
    const result = (await within(dialog()).findByText(/미리보기 · 매입 세금계산서/)).closest("section") as HTMLElement;
    expect(callsTo("/import", "POST")).toHaveLength(1);
    expect(within(dialog()).queryByRole("alert")).toBeNull();
    expect(textOf(result.querySelector("header b"))).toBe("미리보기 · 매입 세금계산서");
    expect(within(result).queryByRole("note")).toBeNull();
    expect(textOf(result.querySelector(".pri-nums"))).toContain("바로빌·전에 올린 것");
    expect(textOf(result.querySelector(".pri-nums"))).not.toContain("겹친 줄");
    expect((dialog().querySelector(".pri-file") as HTMLElement).textContent).toBe("가.xls");
  });

  it("전자계산서(면세)만 고르면 전자세금계산서(과세)도 받으라고 안내 · 통장 출금 파일에는 안내 없음", async () => {
    let kind: "exempt" | "bank" = "exempt";
    stubApi((url, method) => {
      if (url.pathname === `${API}/imports`) return json([]);
      if (url.pathname === `${API}/import` && method === "POST") {
        return kind === "exempt"
          ? json({ ...INVOICE_PREVIEW, files: 1, problems: [], invoiceTypes: { taxable: 0, exempt: 45 } })
          : json({ ...INVOICE_PREVIEW, kind: "bank", files: 2, problems: [], invoiceTypes: undefined });
      }
      return routes()(url);
    });
    await openModal();
    pickFiles([xls("매입전자계산서목록(1~45).xls")]);
    const result = (await within(dialog()).findByText(/미리보기 · 매입 세금계산서/)).closest("section") as HTMLElement;
    expect(within(result).getByRole("note").textContent).toContain("전자세금계산서(과세)가 없어요");
    kind = "bank";
    pickFiles([xls("기업은행 1월.xls"), xls("기업은행 2월.xls")]);
    const bank = (await within(dialog()).findByText(/미리보기 · 통장 출금 · 파일 2개/)).closest("section") as HTMLElement;
    expect(within(bank).queryByRole("note")).toBeNull();
  });

  it("공급사 관리에 없는 세금계산서 발행처: 공급사 표 이름 밑 '세금계산서 발행처' 꼬리표(설명은 title) · 출금 정하기 공급사 목록에 발행처도", async () => {
    const issuer = supplierRow("농업회사법인 해올", "123-45-67890", "missing", 450_000, 0, { fromInvoices: true, deadline: "2026-02-10" });
    const summary = viewOf({ bySupplier: [issuer, ...BY_SUPPLIER], suppliers: [...viewOf().suppliers, "농업회사법인 해올"] });
    stubApi((url) => routes({ summary })(url));
    renderPage();
    await waitFor(() => expect(names()).toContain("농업회사법인 해올"));
    const tag = within(lineOf("농업회사법인 해올")).getByText("세금계산서 발행처");
    expect(tag.getAttribute("title")).toContain("공급사 관리에는 없는 곳이에요");
    expect(within(lineOf("들녘농원")).queryByText("세금계산서 발행처")).toBeNull();

    fireEvent.click(card(/누구에게 보낸 돈인지 모름/));
    fireEvent.click(within(screen.getByText("김바다").closest("li") as HTMLElement).getByRole("button", { name: "공급사 정하기" }));
    const modal = await screen.findByRole("dialog");
    const group = modal.querySelector('optgroup[label="모든 공급사(세금계산서를 보낸 곳 포함)"]') as HTMLOptGroupElement;
    expect(Array.from(group.querySelectorAll("option")).map((option) => option.value)).toContain("농업회사법인 해올");
  });
  it("바로빌 계좌 중 앞 기간이 빈 계좌(하나은행 9월 2일부터 — 2026-12-16 '8월이 비어 있음'): 알림 줄(계좌 · 날짜 · 올릴 기간 · 예전 내역 올리기) · 보낸 돈이 없는 그 전 달 '하나 출금 9.2부터' · 기업은행을 올려 가장 이른 출금이 1월이어도", async () => {
    stubApi((url) => {
      if (url.pathname === `${API}/imports`) return json([]);
      return routes({ summary: viewOf({ bankFrom: "2026-01-05", bankGaps: [{ bankName: "하나은행", tail: "4321", from: "2026-09-02" }] }) })(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    const note = document.querySelector('[data-notice="bank-gap-4321"]') as HTMLElement;
    expect(textOf(note)).toContain("하나은행(끝자리 4321) 출금은 9월 2일부터만 있어요 — 바로빌은 계좌를 등록한 날의 약 석 달 전부터만 내역을 줘요.");
    expect(textOf(note)).toContain("은행에서 1월 1일 ~ 9월 1일 거래내역 엑셀을 받아 '예전 내역 올리기'로 올려 주세요.");
    expect(document.querySelector('[data-notice="bank-from"]')).toBeNull();
    expect(textOf(document.querySelector('.prc-m-col[data-month="2026-08"] .prc-m-sent small'))).toBe("하나 출금 9.2부터");
    expect(textOf(document.querySelector('.prc-m-col[data-month="2026-12"] .prc-m-sent small'))).toBe("출금 3건");
    fireEvent.click(within(note).getByRole("button", { name: /예전 내역 올리기/ }));
    expect(await within(screen.getByRole("dialog")).findByText("아직 올린 파일이 없어요.")).toBeTruthy();
  });
});

// 2026-12-16(관리자 "여기 하단에 그 달에 총 입금금액 · 총 출금금액 2개로 — 더 깔끔하게 처리"): 달마다 대조 판 맨 아래 두 줄(통장 전체 — 바로빌 + 올린 통장 파일) ·
// 출금은 있는데 입금이 빈 달 안내(입금을 넣기 전에 올린 파일) · 올리기 창의 입금 줄(출금이 모두 이미 있어도 입금만 넣기)
describe("출금 대조 — 달마다 총 입금 · 총 출금(2026-12-16)", () => {
  const strip = () => screen.getByRole("group", { name: "달 고르기" });
  const column = (month: string) => strip().querySelector<HTMLButtonElement>(`.prc-m-col[data-month="${month}"]`)!;
  const bank = (month: string, kind: "in" | "out") => column(month).querySelector(`.prc-m-bank.is-${kind}`)!;
  const dialog = () => screen.getByRole("dialog");
  /** 1·2·11월: 출금은 있는데 입금이 비어 있음 */
  const NO_DEPOSITS = MONTHS.map((row) => (row.month === "2026-11"
    ? { ...row, deposits: amount(0, 0) }
    : row.month === "2026-01"
      ? { ...row, withdrawals: amount(3, 1_500_000) }
      : row.month === "2026-02" ? { ...row, withdrawals: amount(2, 300_000) } : row));

  it("맨 아래 두 줄: 칸 이름 '총 입금'(파랑) · '총 출금'(빨강) · 달마다 금액·건수 · 통장 내역이 없는 달 0원 · 입금이 다 있으면 안내 없음", async () => {
    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    const labels = strip().querySelector(".prc-m-labels")!;
    expect(textOf(labels.querySelector(".is-bank.is-in"))).toBe("총 입금");
    expect(textOf(labels.querySelector(".is-bank.is-out"))).toBe("총 출금");
    // 칸 이름 줄 수 = 달 칸 줄 수(머리 · 보낸 돈 · 받은 세금계산서 · 미수취 · 모르는 출금 · 세금계산서 · 총 입금 · 총 출금)
    expect(labels.children).toHaveLength(8);
    expect(column("2026-12").children).toHaveLength(8);
    expect(textOf(bank("2026-12", "in"))).toBe("총 입금9,800,000원12건");
    expect(textOf(bank("2026-12", "out"))).toBe("총 출금7,140,000원7건");
    expect(bank("2026-12", "in").className).toContain("is-some");
    expect(bank("2026-12", "out").className).toContain("is-some");
    expect(textOf(bank("2026-11", "in"))).toBe("총 입금3,200,000원8건");
    expect(textOf(bank("2026-11", "out"))).toBe("총 출금800,000원1건");
    expect(textOf(bank("2026-05", "in"))).toBe("총 입금0원");
    expect(textOf(bank("2026-05", "out"))).toBe("총 출금0원");
    expect(bank("2026-05", "out").className).not.toContain("is-some");
    expect(document.querySelector(".prc-months-note.is-deposits")).toBeNull();
  });

  it("출금은 있는데 입금이 빈 달: 칸 '입금 자료 없음' · 판 아래 '1월~2월 · 11월' 안내(입금 넣기 전에 올린 파일 → 원본을 다시) · 안내의 '예전 내역 올리기'로 창 열기", async () => {
    stubApi((url) => {
      if (url.pathname === `${API}/imports`) return json([]);
      return routes({ summary: viewOf({ months: NO_DEPOSITS, bankImportsWithoutDeposits: 2 }) })(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(textOf(bank("2026-11", "in"))).toBe("총 입금–입금 자료 없음");
    expect(bank("2026-11", "in").className).toContain("is-missing");
    expect(textOf(bank("2026-01", "out"))).toBe("총 출금1,500,000원3건");
    expect(textOf(bank("2026-12", "in"))).toBe("총 입금9,800,000원12건");
    const note = document.querySelector(".prc-months-note.is-deposits") as HTMLElement;
    expect(textOf(note)).toBe("1월~2월 · 11월은 출금은 있는데 총 입금이 비어 있어요. 예전에 올린 통장 파일은 출금만 넣었어요 — 은행에서 받은 거래내역 엑셀(입금·출금이 함께 있는 원본)을 '예전 내역 올리기'로 다시 올리면 입금이 채워져요. 이미 들어간 출금은 건너뛰어요. 예전 내역 올리기");
    fireEvent.click(within(note).getByRole("button", { name: /예전 내역 올리기/ }));
    expect(await within(dialog()).findByText("아직 올린 파일이 없어요.")).toBeTruthy();
    expect(textOf(dialog().querySelector(".pri-intro"))).toContain("입금은 달마다 대조 판 '총 입금'");
  });

  it("입금을 넣기 전 기록이 없으면 다른 안내(그 달 거래내역을 올리라고)", async () => {
    stubApi(routes({ summary: viewOf({ months: NO_DEPOSITS, bankImportsWithoutDeposits: 0 }) }));
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(textOf(document.querySelector(".prc-months-note.is-deposits span"))).toBe("1월~2월 · 11월은 출금은 있는데 총 입금이 비어 있어요. 그 달 은행 거래내역 엑셀(입금·출금이 함께 있는 원본)을 '예전 내역 올리기'로 올리면 채워져요. 이미 들어간 출금은 건너뛰어요.");
  });

  it("올리기 창: 입금 줄(새로 넣을 것 · 이미 있음) · 출금이 모두 이미 있어도 '입금 N건 넣기' · 알림 · 올린 기록 '입금 N건'과 예전 기록 '출금만' · 지우기 알림 · 둘 다 새로 있으면 '출금 N건 · 입금 N건 넣기'", async () => {
    const OLD = { id: "0000000000a1", kind: "bank", at: "2026-12-15T01:00:00.000Z", by: "kim@doogo.test", rows: 226, amount: 118_175_110, from: "2026-01-03", to: "2026-09-21", removedAt: null as string | null };
    const NEW = { id: "0000000000b2", kind: "bank", at: "2026-12-16T03:00:00.000Z", by: "kim@doogo.test", rows: 0, amount: 0, from: "2026-01-02", to: "2026-03-28", removedAt: null as string | null, files: 1, deposits: 4, depositAmount: 1_250_000 };
    const PREVIEW = {
      kind: "bank", applied: false, importId: null as string | null, fileRows: 3, newRows: 0, duplicates: 3,
      skipped: { deposits: 5, invalid: 0, empty: 0, sales: 0, early: 0 }, problems: [], from: "2026-01-02", to: "2026-03-28", newAmount: 0,
      groups: [], sample: [], files: 1,
      deposits: { fileRows: 5, newRows: 4, duplicates: 1, early: 0, newAmount: 1_250_000 }
    };
    let records: unknown[] = [OLD];
    let both = false;
    stubApi((url, method, _body, form) => {
      if (url.pathname === `${API}/imports` && method === "GET") return json(records);
      if (url.pathname === `${API}/import` && method === "POST") {
        if (both) return json({ ...PREVIEW, newRows: 2, duplicates: 1, newAmount: 70_000, deposits: { ...PREVIEW.deposits, newRows: 3 } });
        if (form?.get("apply") !== "1") return json(PREVIEW);
        records = [NEW, OLD];
        return json({ ...PREVIEW, applied: true, importId: NEW.id });
      }
      if (url.pathname === `${API}/imports/${NEW.id}/remove` && method === "POST") {
        records = [{ ...NEW, removedAt: "2026-12-16T03:05:00.000Z" }, OLD];
        return json({ id: NEW.id, kind: "bank", removed: 4, kept: 0 });
      }
      return routes()(url);
    });
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    fireEvent.click(screen.getByRole("button", { name: /예전 내역 올리기/ }));
    // 입금을 넣기 전에 올린 기록은 '출금만'
    const old = (await within(dialog()).findByText(/통장 출금 226건/)).closest("li") as HTMLElement;
    expect(textOf(old.querySelector("b"))).toBe("통장 출금 226건출금만");

    fireEvent.change(dialog().querySelector("#pri-file")!, { target: { files: [new File(["거래일시,출금,입금\n"], "거래내역조회.xlsx")] } });
    const deposits = await within(dialog()).findByText("입금", { selector: ".pri-deposits > b" });
    expect(textOf(deposits.closest("p"))).toBe("입금새로 넣을 것 4건 1,250,000원 · 이미 있음 1건출금 대조에는 쓰지 않고 달마다 대조 판 '총 입금'에 더해요.");
    // 입금 줄은 '건너뜀'에 넣지 않음
    expect(within(dialog()).queryByText(/^건너뜀:/)).toBeNull();
    const apply = within(dialog()).getByRole("button", { name: "입금 4건 넣기" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("통장 입금 4건을 넣었어요."));
    const added = (await within(dialog()).findByText(/통장 출금 0건/)).closest("li") as HTMLElement;
    expect(textOf(added.querySelector("b"))).toBe("통장 출금 0건 · 입금 4건");
    expect(textOf(added.querySelector("small"))).toContain("1월 2일 ~ 3월 28일 · 0원 · 입금 1,250,000원");
    // 출금 0건이어도 입금이 있으면 지울 수 있음 → 지운 줄 수는 출금·입금을 합쳐
    fireEvent.click(within(added).getByRole("button", { name: "지우기" }));
    fireEvent.click(within(added).getAllByRole("button", { name: /지우기/ }).find((button) => button.className.includes("pri-danger"))!);
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("올린 통장 내역 4줄(출금·입금)을 지웠어요."));

    // 출금·입금 둘 다 새로 있으면 버튼에 둘 다
    both = true;
    fireEvent.change(dialog().querySelector("#pri-file")!, { target: { files: [new File(["거래일시,출금,입금\n"], "거래내역조회 2.xlsx")] } });
    expect(await within(dialog()).findByRole("button", { name: "출금 2건 · 입금 3건 넣기" })).toBeTruthy();
  });
});

// 2026-12-17(관리자 "이제는 년도 별로 보여야 — 내년이면 2027년 · 지금 보는 페이지는 2026년 페이지인데 2026년 총 출금금액 / 총 입금금액을 같이"):
// 머리 오른쪽 연도 칩(대조 시작 해 → 올해) · 고른 해의 달 칸만 · 판 맨 아래(숫자 카드 바로 위) 'N년 합계' 총 입금 · 총 출금 = 그 해 달 칸 두 줄의 합
describe("출금 대조 — 연도 보기 · 연도 합계(2026-12-17)", () => {
  const strip = () => screen.getByRole("group", { name: "달 고르기" });
  const shownMonths = () => Array.from(strip().querySelectorAll(".prc-m-col")).map((item) => item.getAttribute("data-month"));
  const yearChips = () => within(screen.getByRole("group", { name: "연도 고르기" })).getAllByRole("button");
  const yearChip = (label: string) => yearChips().find((item) => textOf(item) === label) as HTMLButtonElement;
  const pressedYear = () => yearChips().filter((item) => item.getAttribute("aria-pressed") === "true").map((item) => textOf(item));
  const yearBar = () => document.querySelector(".prc-months-year") as HTMLElement;
  const allButton = () => within(strip()).getByRole("button", { name: /^모든 달/ });
  const column = (month: string) => strip().querySelector<HTMLButtonElement>(`.prc-m-col[data-month="${month}"]`)!;
  const ALL_2026 = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((month) => `2026-${month}`);

  /** 2027년 1월(오늘 2027-01-14): 새해 첫 달 + 2026년 12달(서버 응답처럼 최근 달 먼저) */
  const JANUARY = { ...MONTHS[MONTHS.length - 1], month: "2027-01", withdrawals: amount(3, 900_000), deposits: amount(5, 2_000_000) };
  const MONTHS_2027 = [JANUARY, ...MONTHS];
  /** 기간마다 그 기간 응답(month가 맞아야 아래 숫자 카드가 그려짐) */
  const routes2027 = (months = MONTHS_2027) => (url: URL) => (url.pathname === API ? json(viewOf({ month: url.searchParams.get("month") ?? "all", months })) : undefined);

  it("2026년 한 해: 머리 연도 칩 '2026년'(골라짐) · 판 맨 아래 '2026년 합계' — 총 입금·총 출금 = 달 칸 맨 아래 두 줄의 합 · 숫자 카드 바로 위 · '모든 달' 아래 '1월부터'", async () => {
    stubApi(routes());
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(yearChips().map((item) => textOf(item))).toEqual(["2026년"]);
    expect(pressedYear()).toEqual(["2026년"]);
    expect(shownMonths()).toEqual(ALL_2026);
    // 12월 9,800,000원(12건) + 11월 3,200,000원(8건) · 출금 7,140,000원(7건) + 800,000원(1건)
    expect(textOf(yearBar())).toBe("2026년 합계1월~12월 · 진행 중총 입금13,000,000원20건총 출금7,940,000원8건");
    expect(yearBar().getAttribute("aria-label")).toBe("2026년 통장 합계");
    // 자리: 달 칸 판 아래 · 숫자 카드 바로 위
    expect(strip().compareDocumentPosition(yearBar()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(yearBar().compareDocumentPosition(document.querySelector(".prc-cards")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(textOf(allButton())).toBe("모든 달1월부터");
    expect(strip().querySelector(".prc-months-grid")!.className).toBe("prc-months-grid");
    // 연도 칩을 눌러도(한 해) 그대로 · 서버를 다시 부르지 않음
    const before = calls.length;
    fireEvent.click(yearChip("2026년"));
    expect(shownMonths()).toEqual(ALL_2026);
    expect(calls.length).toBe(before);
  });

  it("2027년이 되면: 연도 칩 2026년 · 2027년 — 처음은 올해(1월 칸만, 칸을 늘이지 않음) · 2026년을 누르면 1월~12월 칸과 2026년 합계 · 아래 숫자 카드 기간(모든 달)은 그대로 · '모든 달' 아래 '2026년부터'", async () => {
    vi.setSystemTime(new Date("2027-01-14T03:00:00.000Z"));
    stubApi(routes2027());
    renderPage();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(yearChips().map((item) => textOf(item))).toEqual(["2026년", "2027년"]);
    expect(pressedYear()).toEqual(["2027년"]);
    expect(shownMonths()).toEqual(["2027-01"]);
    expect(textOf(column("2027-01").querySelector(".prc-m-head"))).toBe("1월2027년 · 진행 중");
    expect(strip().querySelector(".prc-months-grid")!.className).toBe("prc-months-grid is-few");
    expect(textOf(yearBar())).toBe("2027년 합계1월 · 진행 중총 입금2,000,000원5건총 출금900,000원3건");
    expect(textOf(allButton())).toBe("모든 달2026년부터");
    expect(allButton().getAttribute("aria-pressed")).toBe("true");

    const reads = callsTo("").length;
    fireEvent.click(yearChip("2026년"));
    expect(pressedYear()).toEqual(["2026년"]);
    expect(shownMonths()).toEqual(ALL_2026);
    // 지난해는 '진행 중' 없음 · 12월 칸도
    expect(textOf(yearBar())).toBe("2026년 합계1월~12월총 입금13,000,000원20건총 출금7,940,000원8건");
    expect(textOf(column("2026-12").querySelector(".prc-m-head"))).toBe("12월2026년");
    expect(strip().querySelector(".prc-months-grid")!.className).toBe("prc-months-grid");
    // 연도는 달 칸 판만 — 기간(모든 달)·주소·숫자 카드는 그대로, 서버도 다시 부르지 않음
    expect(search()).toBe("");
    expect(select("기간").value).toBe("all");
    expect(allButton().getAttribute("aria-pressed")).toBe("true");
    expect(callsTo("").length).toBe(reads);
    fireEvent.click(yearChip("2027년"));
    expect(shownMonths()).toEqual(["2027-01"]);
  });

  it("다른 해의 달을 고르면(주소 ?month= · 기간 고르기) 그 해로 · 그 달을 다시 눌러 모든 달이 돼도 그 해 그대로 · 입금이 빈 달은 합계에 '입금 자료 없는 …월 빠짐'(해가 둘이면 연도를 붙임)", async () => {
    vi.setSystemTime(new Date("2027-01-14T03:00:00.000Z"));
    // 2026년 11월: 출금은 있는데 입금이 빔(입금을 넣기 전에 올린 통장 파일)
    const months = MONTHS_2027.map((row) => (row.month === "2026-11" ? { ...row, deposits: amount(0, 0) } : row));
    stubApi(routes2027(months));
    renderPage("/admin/purchaseReconcile?month=2026-11");
    await waitFor(() => expect(column("2026-11")?.getAttribute("aria-pressed")).toBe("true"));
    expect(pressedYear()).toEqual(["2026년"]);
    expect(shownMonths()).toEqual(ALL_2026);
    expect(textOf(yearBar())).toBe("2026년 합계1월~12월총 입금9,800,000원12건 · 입금 자료 없는 2026년 11월 빠짐총 출금7,940,000원8건");
    expect(textOf(document.querySelector(".prc-months-note.is-deposits span"))).toMatch(/^2026년 11월은 출금은 있는데 총 입금이 비어 있어요\./);

    // 고른 달을 다시 누르면 모든 달 — 연도는 그대로 2026년
    fireEvent.click(column("2026-11"));
    await waitFor(() => expect(search()).toBe(""));
    await waitFor(() => expect(allButton().getAttribute("aria-pressed")).toBe("true"));
    expect(pressedYear()).toEqual(["2026년"]);
    expect(shownMonths()).toEqual(ALL_2026);

    // 기간 고르기로 2027년 1월 → 판도 2027년
    fireEvent.change(select("기간"), { target: { value: "2027-01" } });
    await waitFor(() => expect(column("2027-01")?.getAttribute("aria-pressed")).toBe("true"));
    expect(pressedYear()).toEqual(["2027년"]);
    expect(shownMonths()).toEqual(["2027-01"]);
    expect(textOf(yearBar())).toBe("2027년 합계1월 · 진행 중총 입금2,000,000원5건총 출금900,000원3건");
  });

  it("읽기 전에는 합계 '–' · 입금 칸이 없는 응답(예전 서버)은 총 입금 '–'", async () => {
    // 첫 응답을 잡아 두었다가 보냄 · 달 줄에서 입금 칸(deposits)을 뺀 예전 서버 응답
    const held: { send?: () => void } = {};
    const oldMonths = MONTHS.map((row) => {
      const copy: Record<string, unknown> = { ...row };
      delete copy.deposits;
      return copy;
    });
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
      held.send = () => resolve(json(viewOf({ months: oldMonths })));
    })));
    renderPage();
    expect(textOf(yearBar())).toBe("2026년 합계1월~12월 · 진행 중총 입금–총 출금–");
    await waitFor(() => expect(held.send).toBeTypeOf("function"));
    held.send!();
    await waitFor(() => expect(names()).toHaveLength(3));
    expect(textOf(yearBar())).toBe("2026년 합계1월~12월 · 진행 중총 입금–총 출금7,940,000원8건");
  });
});
