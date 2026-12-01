// 정산서 발송내역(2026-12-01 관리자 요청 "메일로 보낸 정산서를 어드민에서 — 몇 월 며칠에 어떤 정산서를 누구한테, 어떻게, 금액은 어떻게 —
// 누르면 팝업으로, 메뉴 '정산서 발송내역', 검색 · 날짜 지정"): 목록 · 요약 · 검색 · 기간 · 종류 · 결과 · 팝업(보낸 내용 · 금액 · 보낸 메일).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { SettlementMailHistoryAdmin, historyRange, sentFullLabel } from "@/pages/admin/SettlementMailHistoryAdmin";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: "서버 오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

const calls: URL[] = [];
function stubApi(handler: (url: URL) => Response | undefined) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, "http://localhost");
    calls.push(url);
    return handler(url) ?? json({ message: "없는 주소" }, 404);
  }));
}
const listCalls = () => calls.filter((url) => url.pathname === "/api/settlement-mail/admin/history");
const lastList = () => listCalls().at(-1)!;

const ROWS = [
  { id: "h1", sentAt: "2026-11-30T23:03:00.000Z", sentDate: "2026-12-01", mailKind: "fee", supplierName: "주간농원", supplierId: "sup-w", toEmails: ["weekly@example.com", "second@example.com"], subject: "[두고푸드] 11월 판매 수수료 청구서 · 2,400원 입금 요청 · 12월 1~3일", title: "11월 판매 수수료 정산서", periodText: "11월 1일 ~ 11월 30일 판매분", amount: 2400, status: "sent", error: null, trigger: "cron", sentBy: null, resend: false, legacy: false, attachments: 0, hasContent: true },
  { id: "h2", sentAt: "2026-11-30T23:02:00.000Z", sentDate: "2026-12-01", mailKind: "settlement", supplierName: "월간상회", supplierId: "sup-m", toEmails: ["monthly@example.com"], subject: "[두고푸드] 11월 판매분 정산서 · 15,000원 입금 예정 · 12월 1~3일", title: "11월 정산서", periodText: "11월 1일 ~ 11월 30일 판매분", amount: 15000, status: "failed", error: "메일 서버가 받지 않았어요(주소·발송 설정 확인)", trigger: "admin", sentBy: "master", resend: true, legacy: false, attachments: 2, hasContent: true },
  { id: "h3", sentAt: "2026-11-22T23:05:01.120Z", sentDate: "2026-11-23", mailKind: "settlement", supplierName: "주간농원", supplierId: null, toEmails: ["weekly@example.com"], subject: "", title: "11.16 ~ 11.22 정산서", periodText: "11월 16일(월) ~ 11월 22일(일) 판매분", amount: 30000, status: "sent", error: null, trigger: "cron", sentBy: null, resend: false, legacy: true, attachments: 0, hasContent: false }
];

function list(overrides: Record<string, unknown> = {}) {
  return {
    ready: true, from: "2026-10-01", to: "2026-12-01", q: "", kind: "all", status: "all", page: 1, size: 20, total: ROWS.length, suppliers: 1,
    facets: [
      { mailKind: "settlement", status: "sent", count: 1, amount: 30000 },
      { mailKind: "settlement", status: "failed", count: 1, amount: 15000 },
      { mailKind: "fee", status: "sent", count: 1, amount: 2400 }
    ],
    rows: ROWS,
    imported: { at: "2026-12-01T00:00:00.000Z", count: 1 },
    ...overrides
  };
}

const MAIL_HTML = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>정산서</title></head><body><a href="https://doogofood.site/api/settlement-mail/download?t=abc">정산서 다운로드 받기</a></body></html>';
const DETAILS: Record<string, unknown> = {
  h1: {
    ...ROWS[0], fromAddress: "cs.doogo@gmail.com", transport: "smtp",
    periods: [{ kind: "fee", period: "2026-11", start: "2026-11-01", end: "2026-11-30", payoutFrom: "2026-12-01", payoutTo: "2026-12-03", type: "commission", commissionRate: 10 }],
    details: { saleAmount: 24000, returnAmount: 0, netAmount: 24000, commissionRate: 10, commission: 2400, supply: 2182, tax: 218, total: 2400, vatIncluded: true, orders: 1, quantity: 2, account: "테스트은행 ···2233 (예금주 (주) 두고홀딩스)", feeStatus: "pending", attempt: 1 },
    attachmentNames: [], html: "<html><head></head><body>청구서 메일</body></html>", text: "청구서 글자"
  },
  h2: {
    ...ROWS[1], fromAddress: "cs.doogo@gmail.com", transport: "smtp",
    periods: [{ kind: "monthly", period: "2026-11", start: "2026-11-01", end: "2026-11-30", payoutFrom: "2026-12-01", payoutTo: "2026-12-03", type: "wholesale", commissionRate: 10, goodsAmount: 15000, shippingFee: 0, payoutAmount: 15000, carry: 0, suggested: 15000 }],
    details: { orders: 1, quantity: 3, returnQuantity: 0, previousPayout: null, products: [{ name: "월간 고구마 5kg", quantity: 3, amount: 15000 }], productCount: 1, attachmentsMissing: false, downloadExpiresAt: "2027-05-30T00:00:00.000Z", account: null, attempt: 2 },
    attachmentNames: ["두고푸드_거래명세서_월간상회_2026-11.pdf", "두고푸드_거래명세서_월간상회_2026-11.xlsx"], html: MAIL_HTML, text: "정산서 글자 본문"
  },
  h3: {
    ...ROWS[2], fromAddress: null, transport: null,
    periods: [{ kind: "weekly", period: "2026-11-16", start: "2026-11-16", end: "2026-11-22", payoutFrom: "2026-11-23", payoutTo: "2026-11-23", suggested: 30000 }],
    details: {}, attachmentNames: [], html: null, text: null
  }
};

function renderPage() {
  return render(<MemoryRouter><SettlementMailHistoryAdmin /></MemoryRouter>);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T03:00:00.000Z")); // 한국 12월 1일 낮 12시
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  toastMock.error.mockClear();
  document.body.innerHTML = "";
});

describe("정산서 발송내역 화면", () => {
  it("기간 빠른 고르기 → 보낸 날 범위(한국 날짜)", () => {
    expect(historyRange("today", "2026-12-01")).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(historyRange("week", "2026-12-01")).toEqual({ from: "2026-11-25", to: "2026-12-01" });
    expect(historyRange("month", "2026-12-01")).toEqual({ from: "2026-12-01", to: "2026-12-01" });
    expect(historyRange("lastMonth", "2026-12-01")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(historyRange("quarter", "2026-12-01")).toEqual({ from: "2026-10-01", to: "2026-12-01" });
    expect(historyRange("all", "2026-12-01")).toEqual({ from: null, to: null });
    expect(sentFullLabel("2026-11-30T23:03:00.000Z")).toBe("2026년 12월 1일 (화) 오전 8:03");
    expect(sentFullLabel("2026-12-01T06:30:00.000Z")).toBe("2026년 12월 1일 (화) 오후 3:30");
  });

  it("목록 · 요약: 언제 · 어떤 정산서 · 누구에게 · 금액 · 보낸 방법 · 결과 · 예전 기록", async () => {
    stubApi((url) => (url.pathname === "/api/settlement-mail/admin/history" ? json(list()) : undefined));
    renderPage();
    expect(await screen.findByRole("heading", { name: "정산서 발송내역" })).toBeTruthy();
    const rows = await screen.findAllByRole("button", { name: /자세히 보기/ });
    expect(rows).toHaveLength(3);
    // 처음 기간 = 최근 3개월, 20통씩
    expect(Object.fromEntries(lastList().searchParams)).toEqual({ from: "2026-10-01", to: "2026-12-01", page: "1", size: "20" });

    const fee = within(rows[0]);
    expect(fee.getByText("12월 1일 (화)")).toBeTruthy();
    expect(fee.getByText("오전 8:03")).toBeTruthy();
    expect(fee.getByText("수수료 정산서")).toBeTruthy();
    expect(fee.getByText("11월 판매 수수료 정산서")).toBeTruthy();
    expect(fee.getByText("weekly@example.com 외 1곳")).toBeTruthy();
    expect(fee.getByText("2,400원")).toBeTruthy();
    expect(fee.getByText("입금 요청")).toBeTruthy();
    expect(fee.getByText("아침 8시 자동")).toBeTruthy();
    expect(fee.getByText("보냄")).toBeTruthy();

    const failed = within(rows[1]);
    expect(failed.getByText("11월 정산서")).toBeTruthy();
    expect(failed.getByText("관리자가 직접 · master")).toBeTruthy();
    expect(failed.getByText("다시 보냄")).toBeTruthy();
    expect(failed.getByText(/첨부 2개/)).toBeTruthy();
    expect(failed.getByText("실패")).toBeTruthy();
    expect(failed.getByText("메일 서버가 받지 않았어요(주소·발송 설정 확인)")).toBeTruthy();
    expect(within(rows[2]).getByText("예전 기록")).toBeTruthy();

    const stats = screen.getByLabelText("요약");
    expect(within(stats).getByText("보낸 메일").closest("article")?.textContent).toContain("2통실패 1통");
    expect(within(stats).getByText("메일 받은 공급사").closest("article")?.textContent).toContain("1곳");
    expect(within(stats).getByText("정산서 입금 예정 합계").closest("article")?.textContent).toContain("30,000원보낸 정산서 1통");
    expect(within(stats).getByText("판매 수수료 청구 합계").closest("article")?.textContent).toContain("2,400원보낸 수수료 정산서 1통");
    // 종류 · 결과 칸의 수
    const kinds = screen.getByRole("group", { name: "메일 종류" });
    expect(within(kinds).getByRole("button", { name: /^전체/ })?.textContent).toContain("전체3");
    expect(within(kinds).getByRole("button", { name: /^정산서/ })?.textContent).toContain("정산서2");
    expect(within(kinds).getByRole("button", { name: /수수료 정산서/ })?.textContent).toContain("수수료 정산서1");
    const results = screen.getByRole("group", { name: "결과" });
    expect(within(results).getByRole("button", { name: /보냄/ })?.textContent).toContain("보냄2");
    expect(within(results).getByRole("button", { name: /실패/ })?.textContent).toContain("실패1");
    expect(screen.getByText(/이 기능을 만들기 전에 보낸 메일 1통은/)).toBeTruthy();
  });

  it("검색 · 기간 빠른 고르기 · 날짜 지정 · 종류 · 결과 → 서버에 그 조건으로 물어봄", async () => {
    stubApi((url) => (url.pathname === "/api/settlement-mail/admin/history" ? json(list()) : undefined));
    renderPage();
    await screen.findAllByRole("button", { name: /자세히 보기/ });

    fireEvent.change(screen.getByRole("searchbox", { name: /공급사 · 이메일 · 메일 제목/ }), { target: { value: " 주간농원 " } });
    await waitFor(() => expect(lastList().searchParams.get("q")).toBe("주간농원"), { timeout: 2000 });

    fireEvent.click(within(screen.getByRole("group", { name: "메일 종류" })).getByRole("button", { name: /수수료 정산서/ }));
    await waitFor(() => expect(lastList().searchParams.get("kind")).toBe("fee"));
    fireEvent.click(within(screen.getByRole("group", { name: "결과" })).getByRole("button", { name: /실패/ }));
    await waitFor(() => expect(lastList().searchParams.get("status")).toBe("failed"));

    fireEvent.click(screen.getByRole("button", { name: "지난달" }));
    await waitFor(() => expect(lastList().searchParams.get("from")).toBe("2026-11-01"));
    expect(lastList().searchParams.get("to")).toBe("2026-11-30");
    expect(screen.getByText("2026년 11월 1일 ~ 11월 30일", { selector: ".smh-range-label" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "날짜 지정" }));
    fireEvent.change(screen.getByLabelText("시작 날짜"), { target: { value: "2026-11-15" } });
    fireEvent.change(screen.getByLabelText("끝 날짜"), { target: { value: "2026-11-20" } });
    await waitFor(() => expect(lastList().searchParams.get("to")).toBe("2026-11-20"));
    expect(lastList().searchParams.get("from")).toBe("2026-11-15");

    fireEvent.click(screen.getByRole("button", { name: "전체 기간" }));
    await waitFor(() => expect(lastList().searchParams.has("from")).toBe(false));
    expect(lastList().searchParams.has("to")).toBe(false);
    expect(Object.fromEntries(lastList().searchParams)).toEqual({ q: "주간농원", kind: "fee", status: "failed", page: "1", size: "20" });
  });

  it("줄을 누르면 팝업: 보낸 내용(받는 주소 · 보낸 주소 · 방법 · 첨부 · 결과) · 정산 금액 내역 · 보낸 메일 그대로 · 글자로 보기 · Esc", async () => {
    stubApi((url) => {
      if (url.pathname === "/api/settlement-mail/admin/history") return json(list());
      const id = url.pathname.split("/").at(-1)!;
      if (url.pathname.startsWith("/api/settlement-mail/admin/history/") && DETAILS[id]) return json(DETAILS[id]);
      return undefined;
    });
    renderPage();
    const rows = await screen.findAllByRole("button", { name: /자세히 보기/ });
    fireEvent.click(rows[1]);
    const dialog = await screen.findByRole("dialog", { name: "월간상회 · 11월 정산서" });
    const view = within(dialog);
    expect(view.getByText("2026년 12월 1일 (화) 오전 8:02에 보내려 했지만 보내지 못했어요")).toBeTruthy();
    expect(view.getByText("monthly@example.com")).toBeTruthy();
    expect(view.getByText(/cs\.doogo@gmail\.com/, { selector: "dd" })).toBeTruthy();
    expect(view.getByText("[두고푸드] 11월 판매분 정산서 · 15,000원 입금 예정 · 12월 1~3일")).toBeTruthy();
    expect(view.getByText("관리자가 직접 보냄 (master) · 다시 보냄 · 2번째 시도")).toBeTruthy();
    // 긴 파일 이름은 _ 뒤에서 줄을 바꿀 수 있게 나눠 그림
    expect(dialog.querySelector(".smh-files")?.textContent).toBe("PDF두고푸드_거래명세서_월간상회_2026-11.pdf엑셀두고푸드_거래명세서_월간상회_2026-11.xlsx");
    expect(view.getByText("보내지 못함 — 메일 서버가 받지 않았어요(주소·발송 설정 확인)")).toBeTruthy();
    // 정산 금액 내역(일반 도매: 공급 금액 + 배송비 = 정산 금액 → 입금 예정 금액 · 입금 예정일)
    const amounts = view.getByRole("region", { name: "금액" });
    for (const [label, value] of [["판매 기간", "11월 1일 ~ 11월 30일 · 월 정산"], ["정산 방식", "일반 도매(매입)"], ["공급 금액", "15,000원"], ["배송비", "0원"], ["입금 예정 금액", "15,000원"], ["입금 예정일", "12월 1~3일"], ["판매 요약", "주문 1건 · 판매 3개 · 반품 0개"], ["입금 계좌", "등록 전(메일에 등록 안내)"], ["다운로드 링크", "2027년 5월 30일까지"]] as const) {
      expect(within(amounts).getByText(label).closest("div")?.textContent).toContain(value);
    }
    expect(within(amounts).getByText("월간 고구마 5kg")).toBeTruthy();
    // 보낸 메일 그대로(링크는 새 창) · 글자로 보기
    const frame = dialog.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-popups allow-popups-to-escape-sandbox");
    expect(frame.getAttribute("srcdoc")).toContain('<head><base target="_blank"><meta charset="utf-8">');
    expect(frame.getAttribute("srcdoc")).toContain("정산서 다운로드 받기");
    fireEvent.click(view.getByRole("tab", { name: "글자로 보기" }));
    expect(view.getByText("정산서 글자 본문")).toBeTruthy();
    expect(dialog.querySelector("iframe")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 판매 수수료 청구서: 판매 대금 × 10% · 공급가액 + 부가세 · 입금 요청 금액 · 입금 계좌(끝 4자리)
    fireEvent.click(rows[0]);
    const bill = await screen.findByRole("dialog", { name: "주간농원 · 11월 판매 수수료 정산서" });
    const billAmounts = within(within(bill).getByRole("region", { name: "금액" }));
    for (const [label, value] of [["판매 금액", "24,000원"], ["판매 대금", "24,000원배송비 제외"], ["판매 수수료", "2,400원판매 대금 × 10%"], ["세금계산서", "공급가액 2,182원 + 부가세 218원"], ["입금 요청 금액", "2,400원"], ["입금 기간", "12월 1~3일"], ["입금 계좌", "테스트은행 ···2233 (예금주 (주) 두고홀딩스)"]] as const) {
      expect(billAmounts.getByText(label).closest("div")?.textContent).toContain(value);
    }
    expect(within(bill).getByText("없음(수수료 정산서는 파일을 붙이지 않아요)")).toBeTruthy();
    fireEvent.click(within(bill).getAllByRole("button", { name: "닫기" }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 예전 기록: 메일 내용 없음 안내 · 금액만
    fireEvent.click(rows[2]);
    const legacy = await screen.findByRole("dialog", { name: "주간농원 · 11.16 ~ 11.22 정산서" });
    expect(within(legacy).getByText(/이 기능을 만들기 전에 보낸 메일이라/)).toBeTruthy();
    expect(within(legacy).getByText("메일 내용이 남아 있지 않아요.")).toBeTruthy();
    expect(within(within(legacy).getByRole("region", { name: "금액" })).getByText("입금 예정 금액").closest("div")?.textContent).toContain("30,000원");
  });

  it("빈 목록 · 조건 지우기 · 전체 기간 / 운영 배포 전 · 불러오기 실패", async () => {
    stubApi((url) => (url.pathname === "/api/settlement-mail/admin/history" ? json(list({ total: 0, rows: [], facets: [], suppliers: 0, imported: null })) : undefined));
    const first = renderPage();
    expect(await screen.findByText("이 기간에 보낸 메일이 없어요.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "전체 기간으로 보기" }));
    await waitFor(() => expect(lastList().searchParams.has("from")).toBe(false));
    first.unmount();

    stubApi((url) => (url.pathname === "/api/settlement-mail/admin/history" ? json(list({ ready: false, total: 0, rows: [], facets: [], suppliers: 0, imported: null })) : undefined));
    const second = renderPage();
    expect(await screen.findByText("정산서 발송내역은 운영 배포가 끝난 뒤부터 쌓여요.")).toBeTruthy();
    second.unmount();

    stubApi(() => json({}, 500));
    renderPage();
    expect(await screen.findByText("정산서 발송내역을 불러오지 못했어요.")).toBeTruthy();
    expect(toastMock.error).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /다시 불러오기/ })).toBeTruthy();
  });
});
