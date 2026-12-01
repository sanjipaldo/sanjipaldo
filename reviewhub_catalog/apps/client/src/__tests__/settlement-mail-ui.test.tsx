// 정산일 아침 8시 공급사 자동 메일(2026-11-30): 공급사 정산 '오늘 지급할 것' 아래 한 줄 → 자세히 창(켜기·끄기 · 보내는 주소 ·
// 오늘 보낼 공급사 · 미리보기 · 지금 보내기 · 최근 실행). 서버가 없으면(배포 전 미리보기) 줄을 그리지 않아요.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

import { SettlementMailStrip } from "@/pages/admin/settlement-mail-admin";

type Call = { url: string; method: string; body: unknown };

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify({ ok: status < 400, data, ...(status >= 400 ? { error: { message: "오류" } } : {}) }), { status, headers: { "Content-Type": "application/json" } });
}

function stubApi(handler: (url: string, method: string, body: unknown) => Response | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body ?? null;
    calls.push({ url, method, body: typeof raw === "string" ? JSON.parse(raw) : raw });
    return handler(url, method, calls.at(-1)?.body) ?? json({ message: "없는 주소" }, 404);
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  document.body.innerHTML = "";
});

const item = (kind: string, period: string, suggested: number) => ({ kind, period, start: period.length === 7 ? `${period}-01` : period, end: period, payoutFrom: "2026-11-30", payoutTo: "2026-11-30", type: "commission", commissionRate: 10, payoutAmount: suggested, carry: 0, suggested });

function status(enabled = true) {
  return {
    today: "2026-11-30",
    hour: 8,
    enabled,
    transport: "smtp",
    from: "cs.doogo@gmail.com",
    replyTo: "cs.doogo@gmail.com",
    dailySkipped: 1,
    targets: [
      { supplierName: "월간상회", supplierId: "sup-m", emails: ["monthly@example.com"], amount: 15000, status: "pending", sentAt: null, sentTo: [], tries: 0, error: null, items: [item("monthly", "2026-10", 15000)] },
      { supplierName: "주소없는농장", supplierId: "sup-n", emails: [], amount: 10000, status: "no-email", sentAt: null, sentTo: [], tries: 0, error: null, items: [item("weekly", "2026-11-23", 10000)] },
      { supplierName: "주간농원", supplierId: "sup-w", emails: ["weekly@example.com", "second@example.com"], amount: 27000, status: "sent", sentAt: "2026-11-29T23:03:00.000Z", sentTo: ["weekly@example.com"], tries: 0, error: null, items: [item("weekly", "2026-11-23", 27000)] }
    ],
    runs: [{ at: "2026-11-29T23:03:00.000Z", date: "2026-11-30", trigger: "cron", by: null, targets: 3, sent: 1, failed: 0, noEmail: 1, leftover: 0 }]
  };
}

describe("정산일 자동 메일 관리자 칸", () => {
  it("한 줄 요약 → 자세히 창: 보내는 주소 · 상태 · 이메일 넣기 링크 · 매일 정산 안내 · 최근 실행", async () => {
    stubApi((url) => (url.endsWith("/api/settlement-mail/admin") ? json(status()) : undefined));
    render(<MemoryRouter><SettlementMailStrip /></MemoryRouter>);
    const strip = await screen.findByRole("button", { name: /정산일 자동 메일/ });
    expect(strip.textContent).toContain("매일 오전 8시");
    expect(strip.textContent).toContain("오늘 1곳 보냄 · 보낼 곳 1 · 이메일 없음 1");
    fireEvent.click(strip);
    const dialog = await screen.findByRole("dialog", { name: "정산일 자동 메일" });
    expect(within(dialog).getByRole("switch")).toHaveProperty("checked", true);
    expect(dialog.textContent).toContain("보내는 주소 cs.doogo@gmail.com");
    expect(dialog.textContent).toContain("매일 정산 1곳은 그날 판매분이 낮에 정해져 아침 메일에서 빼요.");
    expect(dialog.textContent).toContain("11월 30일(월) 보낼 정산 메일 3곳");
    const cards = within(dialog).getAllByRole("listitem").filter((node) => node.classList.contains("smail-card"));
    expect(cards.map((card) => card.querySelector("strong")?.textContent)).toEqual(["월간상회", "주소없는농장", "주간농원"]);
    expect(cards[2].textContent).toContain("보냄 · 오전 8:03");
    expect(cards[2].textContent).toContain("weekly@example.com, second@example.com");
    expect(within(cards[1]).getByRole("link", { name: /이메일 넣기/ }).getAttribute("href")).toBe("/admin/suppliers?supplier=sup-n");
    expect(within(cards[1]).queryByRole("button", { name: /보내기/ })).toBeNull();
    expect(dialog.textContent).toContain("2026년 10월 판매분");
    expect(dialog.textContent).toContain("15,000원");
    expect(dialog.textContent).toContain("자동");
    expect(dialog.textContent).toContain("보냄 1 · 이메일 없음 1");
    expect(dialog.textContent).toContain("아직 보내지 않은 곳 1곳");
  });

  it("미리보기 · 끄기 · 지금 보내기(확인 뒤) · 이미 보낸 곳 다시 보내기", async () => {
    let enabled = true;
    const calls = stubApi((url, method, body) => {
      if (url.endsWith("/api/settlement-mail/admin")) return json(status(enabled));
      if (url.includes("/api/settlement-mail/admin/preview")) return json({ sample: false, to: ["weekly@example.com"], attachments: ["두고푸드_거래명세서_주간농원_2026-11-23~11-29.pdf", "두고푸드_거래명세서_주간농원_2026-11-23~11-29.xlsx"], subject: "[두고푸드] 11.23 ~ 11.29 판매분 정산서 · 27,000원 입금 예정 · 11월 30일(월)", html: "<p>27,000원 입금 예정이에요</p>" });
      if (url.endsWith("/api/settlement-mail/admin/settings") && method === "PUT") {
        enabled = (body as { enabled: boolean }).enabled;
        return json({ enabled });
      }
      if (url.endsWith("/api/settlement-mail/admin/send") && method === "POST") return json({ sent: 1, failed: 0, leftover: 0 });
      return undefined;
    });
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    render(<MemoryRouter><SettlementMailStrip /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /정산일 자동 메일/ }));
    const dialog = await screen.findByRole("dialog", { name: "정산일 자동 메일" });

    // 미리보기 → 목록으로
    const weekly = within(dialog).getAllByRole("listitem").find((node) => node.classList.contains("smail-card") && node.textContent?.includes("주간농원"))!;
    fireEvent.click(within(weekly).getByRole("button", { name: /미리보기/ }));
    const preview = await screen.findByRole("dialog", { name: "메일 미리보기 · 주간농원" });
    expect(calls.some((call) => call.url.includes(`/preview?supplier=${encodeURIComponent("주간농원")}`))).toBe(true);
    expect(preview.textContent).toContain("weekly@example.com");
    expect(preview.textContent).toContain("[두고푸드] 11.23 ~ 11.29 판매분 정산서 · 27,000원 입금 예정");
    // 붙일 거래명세서 파일(PDF·엑셀)
    expect(preview.textContent).toContain("첨부두고푸드_거래명세서_주간농원_2026-11-23~11-29.pdf, 두고푸드_거래명세서_주간농원_2026-11-23~11-29.xlsx");
    expect(preview.querySelector("iframe")?.getAttribute("srcdoc")).toContain("27,000원 입금 예정이에요");
    expect(preview.querySelector("iframe")?.getAttribute("sandbox")).toBe("");
    fireEvent.click(within(preview).getByRole("button", { name: /목록으로/ }));
    await screen.findByRole("dialog", { name: "정산일 자동 메일" });

    // 지금 보내기: 확인 → POST {} → 다시 불러옴
    fireEvent.click(screen.getByRole("button", { name: /지금 보내기/ }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/send") && call.method === "POST")).toBe(true));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("아직 보내지 않은 1곳에"));
    expect(calls.find((call) => call.url.endsWith("/send"))?.body).toEqual({});
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("1곳에 정산 예정 메일을 보냈어요."));

    // 이미 보낸 곳 다시 보내기 = 그 공급사만 resend
    const sentCard = within(screen.getByRole("dialog", { name: "정산일 자동 메일" })).getAllByRole("listitem").find((node) => node.classList.contains("smail-card") && node.textContent?.includes("주간농원"))!;
    const again = within(sentCard).getByRole("button", { name: /다시 보내기/ });
    fireEvent.click(again);
    await waitFor(() => expect(calls.filter((call) => call.url.endsWith("/send"))).toHaveLength(2));
    expect(calls.filter((call) => call.url.endsWith("/send"))[1].body).toEqual({ suppliers: ["주간농원"], resend: true, mail: "settlement" });

    // 끄기
    fireEvent.click(within(screen.getByRole("dialog", { name: "정산일 자동 메일" })).getByRole("switch"));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings") && call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/settings"))?.body).toEqual({ enabled: false });
    await waitFor(() => expect(screen.getByText("자동 메일 꺼짐")).toBeTruthy());
  });

  it("보낸 곳 모두 다시 보내기: 확인 창에 공급사 이름 → 보낸 곳만 resend → 다시 보낸 곳은 빼고 셈", async () => {
    let resent = false;
    const sentStatus = () => {
      const base = status();
      const sentAt = resent ? "2026-11-30T02:10:05.000Z" : "2026-11-29T23:03:00.000Z";
      return {
        ...base,
        targets: [
          ...base.targets.filter((target) => target.status !== "sent"),
          { supplierName: "주간농원", supplierId: "sup-w", emails: ["weekly@example.com"], amount: 27000, status: "sent", sentAt, sentTo: ["weekly@example.com"], tries: 0, error: null, items: [item("weekly", "2026-11-23", 27000)] },
          { supplierName: "로얄농장", supplierId: "sup-r", emails: ["royal@example.com"], amount: 51000, status: "sent", sentAt, sentTo: ["royal@example.com"], tries: 0, error: null, items: [item("monthly", "2026-11", 51000)] }
        ]
      };
    };
    const calls = stubApi((url, method) => {
      if (url.endsWith("/api/settlement-mail/admin")) return json(sentStatus());
      if (url.endsWith("/api/settlement-mail/admin/send") && method === "POST") {
        resent = true;
        return json({ at: "2026-11-30T02:10:00.000Z", sent: 2, failed: 0, leftover: 0 });
      }
      return undefined;
    });
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    render(<MemoryRouter><SettlementMailStrip /></MemoryRouter>);
    fireEvent.click(await screen.findByRole("button", { name: /정산일 자동 메일/ }));
    const dialog = await screen.findByRole("dialog", { name: "정산일 자동 메일" });
    expect(dialog.textContent).toContain("오늘 보낸 2곳에 정산서를 지금 양식(정산서 다운로드 버튼 · 거래명세서 PDF·엑셀 첨부)으로 한 번 더 보낼 수 있어요.");
    fireEvent.click(within(dialog).getByRole("button", { name: "보낸 2곳 모두 다시 보내기" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/send") && call.method === "POST")).toBe(true));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("이미 보낸 2곳(주간농원, 로얄농장)에"));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("정산서 다운로드 버튼"));
    expect(calls.find((call) => call.url.endsWith("/send"))?.body).toEqual({ suppliers: ["주간농원", "로얄농장"], resend: true, mail: "settlement" });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("2곳에 정산 예정 메일을 보냈어요."));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "정산일 자동 메일" }).textContent).toContain("오늘 보낸 2곳에 다시 보냈어요."));
    expect(within(screen.getByRole("dialog", { name: "정산일 자동 메일" })).queryByRole("button", { name: /모두 다시 보내기/ })).toBeNull();
  });

  it("판매 수수료 청구 메일: 입금 계좌가 없으면 안내·보내기 막음 → 계좌 저장 → 청구서 미리보기·보내기 · 켜기·끄기", async () => {
    let account: { bankName: string; accountNumber: string; accountHolder: string } | null = null;
    let feeEnabled = true;
    const feeStatus = () => ({
      ...status(),
      targets: [],
      fee: {
        enabled: feeEnabled,
        account,
        month: "2026-11",
        dueFrom: "2026-12-01",
        dueTo: "2026-12-03",
        next: null,
        vatIncluded: true,
        targets: [
          { supplierName: "주간농원", supplierId: "sup-w", emails: ["weekly@example.com"], netAmount: 24000, commissionRate: 10, commission: 2400, amount: 2400, feeStatus: "pending", status: "pending", sentAt: null, sentTo: [], tries: 0, error: null },
          { supplierName: "매일농장", supplierId: "sup-d", emails: ["daily@example.com"], netAmount: 5000, commissionRate: 10, commission: 500, amount: 500, feeStatus: "paid", status: "sent", sentAt: "2026-11-30T23:00:10.000Z", sentTo: ["daily@example.com"], tries: 0, error: null }
        ]
      }
    });
    const calls = stubApi((url, method, body) => {
      if (url.endsWith("/api/settlement-mail/admin")) return json(feeStatus());
      if (url.endsWith("/api/settlement-mail/admin/fee-account") && method === "PUT") {
        account = body as typeof account;
        return json({ account });
      }
      if (url.endsWith("/api/settlement-mail/admin/settings") && method === "PUT") {
        feeEnabled = (body as { feeEnabled: boolean }).feeEnabled;
        return json({ enabled: true, feeEnabled });
      }
      if (url.includes("/api/settlement-mail/admin/preview")) return json({ sample: false, to: ["weekly@example.com"], attachments: [], accountMissing: false, subject: "[두고푸드] 11월 판매 수수료 청구서 · 2,400원 입금 요청 · 12월 1~3일", html: "<p>2,400원 입금 요청</p>" });
      if (url.endsWith("/api/settlement-mail/admin/send") && method === "POST") return json({ sent: 0, failed: 0, leftover: 0, fee: { month: "2026-11", targets: 2, sent: 1, failed: 0, noEmail: 0, leftover: 0, billed: 1 } });
      return undefined;
    });
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    render(<MemoryRouter><SettlementMailStrip /></MemoryRouter>);
    const strip = await screen.findByRole("button", { name: /정산일 자동 메일/ });
    expect(strip.textContent).toContain("수수료 정산서 2곳 · 입금 계좌를 넣어 주세요");
    fireEvent.click(strip);
    const dialog = await screen.findByRole("dialog", { name: "정산일 자동 메일" });
    const section = within(dialog).getByRole("region", { name: "판매 수수료 청구 메일" });
    expect(section.textContent).toContain("매월 1일 오전 8시");
    expect(section.textContent).toContain("입금 받을 계좌를 넣어야 판매 수수료 정산서가 나가요");
    expect(section.textContent).toContain("11월 판매분 수수료 정산서 2곳");
    expect(section.textContent).toContain("입금 12월 1~3일");
    const cards = within(section).getAllByRole("listitem").filter((node) => node.classList.contains("smail-card"));
    expect(cards[0].textContent).toContain("11월 판매 수수료 · 입금 요청2,400원");
    expect(cards[0].textContent).toContain("판매 대금 24,000원 × 10%");
    expect(cards[0].textContent).toContain("청구 전");
    expect(cards[1].textContent).toContain("청구함 · 입금 대기");
    expect((within(cards[0]).getByRole("button", { name: /보내기/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(dialog.textContent).toContain("수수료 정산서 1곳은 입금 계좌를 넣으면 보낼 수 있어요");

    // 계좌 저장 → 다시 불러옴 → 계좌 표시 · 보내기 가능
    fireEvent.change(within(section).getByLabelText("은행"), { target: { value: "테스트은행" } });
    fireEvent.change(within(section).getByLabelText("계좌번호"), { target: { value: "000-1111-2222-33" } });
    fireEvent.click(within(section).getByRole("button", { name: "계좌 저장" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/fee-account") && call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/fee-account"))?.body).toEqual({ bankName: "테스트은행", accountNumber: "000-1111-2222-33", accountHolder: "(주) 두고홀딩스" });
    await waitFor(() => expect(screen.getByRole("region", { name: "판매 수수료 청구 메일" }).textContent).toContain("입금 받을 계좌테스트은행 000-1111-2222-33예금주 (주) 두고홀딩스"));

    // 청구서 미리보기(첨부 없음) → 목록으로 → 보내기(청구서만)
    const feeCard = within(screen.getByRole("region", { name: "판매 수수료 청구 메일" })).getAllByRole("listitem").find((node) => node.classList.contains("smail-card") && node.textContent?.includes("주간농원"))!;
    fireEvent.click(within(feeCard).getByRole("button", { name: /미리보기/ }));
    const preview = await screen.findByRole("dialog", { name: "메일 미리보기 · 판매 수수료(영업 대행) 정산서 · 주간농원" });
    expect(calls.some((call) => call.url.includes(`/preview?supplier=${encodeURIComponent("주간농원")}&mail=fee`))).toBe(true);
    expect(preview.textContent).toContain("첨부없음(수수료 정산서는 파일을 붙이지 않아요)");
    fireEvent.click(within(preview).getByRole("button", { name: /목록으로/ }));
    const back = await screen.findByRole("region", { name: "판매 수수료 청구 메일" });
    const sendCard = within(back).getAllByRole("listitem").find((node) => node.classList.contains("smail-card") && node.textContent?.includes("주간농원"))!;
    fireEvent.click(within(sendCard).getByRole("button", { name: /보내기/ }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/send") && call.method === "POST")).toBe(true));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("'주간농원'에 판매 수수료(영업 대행) 정산서를 지금 보낼까요?"));
    expect(calls.find((call) => call.url.endsWith("/send"))?.body).toEqual({ suppliers: ["주간농원"], resend: false, mail: "fee" });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("1곳에 판매 수수료(영업 대행) 정산서를 보냈어요."));

    // 청구서 켜기·끄기
    fireEvent.click(within(screen.getByRole("region", { name: "판매 수수료 청구 메일" })).getByRole("switch", { name: "판매 수수료 청구 메일 켜기" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/settings") && call.method === "PUT")).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/settings"))?.body).toEqual({ feeEnabled: false });
  });

  it("서버가 아직 없으면(404) 줄을 그리지 않아요", async () => {
    stubApi(() => undefined);
    const { container } = render(<MemoryRouter><SettlementMailStrip /></MemoryRouter>);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.querySelector(".smail-strip")).toBeNull();
  });
});
