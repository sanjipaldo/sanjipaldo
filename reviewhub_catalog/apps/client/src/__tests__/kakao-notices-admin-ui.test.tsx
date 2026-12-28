// 관리자 > 공지·팝업 > 품절·가격 카톡(2026-12-27 관리자 요청 "품절 상품 카톡 하나 보내고 그다음 가격 변동 안내 — 가격 변동은
// 가격 변동 페이지 URL + 가격 변동 그림, 품절도 품절 그림으로 · 위치는 공지·팝업"):
// 날짜 고르기(오늘 · 어제 · N일 전 + 그날 품절·가격 변동 수) · ① 품절 안내 카톡 글(공용 규칙 그대로 · 품절 링크 · 품절 그림) ·
// ② 가격 변동 안내 카톡 글(수만 · 가격 변동 링크 · 가격 변동 그림 · 회원 전용이면 끝 줄) · 카톡 글/링크 복사 · 페이지 열기 ·
// 보낼 글이 없으면 카톡 글 복사 막기 · 불러오기 실패 → 다시 불러오기 · 새로 고침.
// ③ 상품 안내 이미지 칸(KakaoCardnews.tsx, 2026-12-28)은 따로 시험하고(kakao-cardnews-ui.test.tsx), 여기서는 가짜 칸으로
// 고른 날짜·오늘·'새로 고침' 신호(reloadKey)를 제대로 넘기는지만 봅니다.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { priceChangeShareText, soldOutShareText, type KakaoNoticesAdminView } from "@repo/shared/kakao-notices";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

const api = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; method: string }>,
  handler: null as null | ((path: string, method: string) => Response | undefined)
}));

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: data }), { status, headers: { "Content-Type": "application/json" } });
}

vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    api.calls.push({ path, method });
    return api.handler?.(path, method) ?? json({ message: "없는 주소" }, 404);
  })
}));

const cardnews = vi.hoisted(() => ({ props: [] as Array<{ day: string; today: string; reloadKey: number }> }));
vi.mock("@/pages/admin/KakaoCardnews", async () => {
  const { createElement } = await import("react");
  return {
    KakaoCardnews: (props: { day: string; today: string; reloadKey: number }) => {
      cardnews.props.push(props);
      return createElement("section", { "aria-label": "③ 상품 안내 이미지", "data-day": props.day, "data-today": props.today, "data-reload": String(props.reloadKey) });
    }
  };
});

import { KakaoNoticesAdmin } from "@/pages/admin/KakaoNoticesAdmin";

function view(overrides: Partial<KakaoNoticesAdminView> = {}): KakaoNoticesAdminView {
  return {
    today: "2026-12-27",
    membersOnly: false,
    days: [
      { day: "2026-12-27", soldOut: ["부사 사과 5kg", "성주 참외 2kg · 특품"], price: { total: 3, up: 1, down: 1, mixed: 1 } },
      { day: "2026-12-26", soldOut: ["제주 한라봉 3kg"], price: { total: 0, up: 0, down: 0, mixed: 0 } },
      { day: "2026-12-25", soldOut: [], price: { total: 0, up: 0, down: 0, mixed: 0 } },
      { day: "2026-12-24", soldOut: [], price: { total: 2, up: 2, down: 0, mixed: 0 } }
    ],
    ...overrides
  };
}

function stubServer(data: KakaoNoticesAdminView) {
  api.handler = (path, method) => (path === "/catalog/admin/kakao-notices" && method === "GET" ? json(data) : undefined);
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const mock = vi.fn(writeText);
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText: mock } });
  return mock;
}

const soldOutCard = () => screen.getByRole("region", { name: "① 품절 안내 카톡" });
const imageCard = () => screen.getByRole("region", { name: "③ 상품 안내 이미지" });
const priceCard = () => screen.getByRole("region", { name: "② 가격 변동 안내 카톡" });
const dayButton = (label: string) => within(screen.getByRole("group", { name: "날짜 고르기" })).getByRole("button", { name: new RegExp(`^${label}`) });

beforeEach(() => {
  api.calls = [];
  api.handler = null;
  cardnews.props = [];
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window.navigator as unknown as Record<string, unknown>).clipboard;
  delete (document as unknown as Record<string, unknown>).execCommand;
});

describe("품절·가격 카톡 — 카톡 글 두 개", () => {
  it("오늘 품절 안내 · 가격 변동 안내 카톡 글(공용 규칙 그대로) · 링크 · 미리보기 그림 · 페이지 열기", async () => {
    stubServer(view());
    render(<KakaoNoticesAdmin />);

    const soldOut = await screen.findByRole("region", { name: "① 품절 안내 카톡" });
    expect(api.calls[0]).toEqual({ path: "/catalog/admin/kakao-notices", method: "GET" });

    // 날짜 칸: 오늘 · 어제 · 2일 전 · 3일 전, 오늘이 골라져 있음
    const group = screen.getByRole("group", { name: "날짜 고르기" });
    const labels = within(group).getAllByRole("button").map((button) => button.querySelector("strong")?.textContent);
    expect(labels).toEqual(["오늘", "어제", "2일 전", "3일 전"]);
    expect(dayButton("오늘").getAttribute("aria-pressed")).toBe("true");
    expect(dayButton("어제").getAttribute("aria-pressed")).toBe("false");
    expect(dayButton("오늘").textContent).toContain("12월 27일(일)");
    expect(dayButton("오늘").textContent).toContain("품절 2");
    expect(dayButton("오늘").textContent).toContain("가격 변동 3");

    // ① 품절 안내
    const soldOutText = soldOutShareText({ day: "2026-12-27", names: ["부사 사과 5kg", "성주 참외 2kg · 특품"] });
    expect(soldOutText).toContain("https://doogofood.site/sold-out?day=2026-12-27");
    expect(within(soldOut).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(soldOutText);
    expect(within(soldOut).getByText("https://doogofood.site/sold-out?day=2026-12-27")).toBeTruthy();
    expect(within(soldOut).getByText("품절 2개")).toBeTruthy();
    expect(within(soldOut).getByText("12월 27일(일) 품절 안내")).toBeTruthy();
    const soldOutOpen = within(soldOut).getByRole("link", { name: "페이지 열기" });
    expect(soldOutOpen.getAttribute("href")).toBe("/sold-out?day=2026-12-27");
    expect(soldOutOpen.getAttribute("target")).toBe("_blank");
    expect(soldOut.querySelector(".mpa-linkcard img")?.getAttribute("src")).toBe("/og-soldout.jpg?v=1");

    // ② 가격 변동 안내: 가격은 넣지 않고 수만
    const price = priceCard();
    const priceText = priceChangeShareText({ day: "2026-12-27", price: { total: 3, up: 1, down: 1, mixed: 1 } });
    expect(priceText).toContain("가격이 바뀐 상품이 3개 있어요. (인상 1개 · 인하 1개 · 변동 1개)");
    expect(priceText).toContain("https://doogofood.site/notices?day=2026-12-27");
    expect(within(price).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(priceText);
    expect(within(price).getByText("https://doogofood.site/notices?day=2026-12-27")).toBeTruthy();
    expect(within(price).getByText("가격 변동 3개")).toBeTruthy();
    expect(within(price).getByText("인상 1")).toBeTruthy();
    expect(within(price).getByText("인하 1")).toBeTruthy();
    expect(within(price).getByText("변동 1")).toBeTruthy();
    expect(within(price).getByRole("link", { name: "페이지 열기" }).getAttribute("href")).toBe("/notices?day=2026-12-27");
    expect(price.querySelector(".mpa-linkcard img")?.getAttribute("src")).toBe("/og-price.jpg?v=1");
    // 회원 전용이 아니면 안내 줄 없음
    expect(within(price).queryByText(/회원 전용 가격이 켜져 있어요/)).toBeNull();

    // 순서: 날짜 → ① 품절 → ② 가격 변동 → ③ 상품 안내 이미지(같은 날짜 · 오늘)
    const regions = screen.getAllByRole("region").map((node) => node.getAttribute("aria-label"));
    expect(regions).toEqual(["보낼 날짜", "① 품절 안내 카톡", "② 가격 변동 안내 카톡", "③ 상품 안내 이미지"]);
    expect(imageCard().getAttribute("data-day")).toBe("2026-12-27");
    expect(imageCard().getAttribute("data-today")).toBe("2026-12-27");
    expect(imageCard().getAttribute("data-reload")).toBe("0");
    // 보내는 순서 안내에 ③ 이미지
    expect(within(screen.getByRole("list", { name: "보내는 순서" })).getByText("상품 안내 이미지 ZIP 받기 → 압축 풀어 사진으로 올리기")).toBeTruthy();
  });

  it("카톡 글 복사 · 링크만 복사(카드마다 그 글·링크)", async () => {
    stubServer(view());
    const writeText = stubClipboard(async () => undefined);
    render(<KakaoNoticesAdmin />);
    const soldOut = await screen.findByRole("region", { name: "① 품절 안내 카톡" });

    fireEvent.click(within(soldOut).getByRole("button", { name: "카톡 글 복사" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("품절 안내 카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요."));
    expect(writeText).toHaveBeenLastCalledWith(soldOutShareText({ day: "2026-12-27", names: ["부사 사과 5kg", "성주 참외 2kg · 특품"] }));

    fireEvent.click(within(soldOut).getByRole("button", { name: "링크만 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("https://doogofood.site/sold-out?day=2026-12-27"));
    expect(toastMock.success).toHaveBeenLastCalledWith("링크를 복사했어요.");

    fireEvent.click(within(priceCard()).getByRole("button", { name: "카톡 글 복사" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenLastCalledWith("가격 변동 안내 카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요."));
    expect(writeText).toHaveBeenLastCalledWith(priceChangeShareText({ day: "2026-12-27", price: { total: 3, up: 1, down: 1, mixed: 1 } }));

    fireEvent.click(within(priceCard()).getByRole("button", { name: "링크만 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("https://doogofood.site/notices?day=2026-12-27"));
  });

  it("클립보드가 막히면 예전 방식으로 복사 · 그것도 안 되면 직접 복사 안내", async () => {
    stubServer(view());
    stubClipboard(async () => { throw new Error("blocked"); });
    const execCommand = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    render(<KakaoNoticesAdmin />);
    const soldOut = await screen.findByRole("region", { name: "① 품절 안내 카톡" });
    const button = within(soldOut).getByRole("button", { name: "카톡 글 복사" });

    fireEvent.click(button);
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("품절 안내 카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요."));
    expect(execCommand).toHaveBeenCalledWith("copy");

    fireEvent.click(button);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요."));
    expect(document.querySelectorAll("textarea")).toHaveLength(0);
  });

  it("다른 날짜를 고르면 그 날짜의 글·링크로 바뀜 · 보낼 글이 없으면 카톡 글 복사 막고 안내(링크는 복사)", async () => {
    stubServer(view());
    const writeText = stubClipboard(async () => undefined);
    render(<KakaoNoticesAdmin />);
    await screen.findByRole("region", { name: "① 품절 안내 카톡" });

    // 어제: 품절 1개 · 가격 변동 없음
    fireEvent.click(dayButton("어제"));
    expect(dayButton("어제").getAttribute("aria-pressed")).toBe("true");
    expect(dayButton("오늘").getAttribute("aria-pressed")).toBe("false");
    expect(within(soldOutCard()).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(soldOutShareText({ day: "2026-12-26", names: ["제주 한라봉 3kg"] }));
    expect(within(soldOutCard()).getByText("https://doogofood.site/sold-out?day=2026-12-26")).toBeTruthy();
    expect(within(soldOutCard()).getByRole("link", { name: "페이지 열기" }).getAttribute("href")).toBe("/sold-out?day=2026-12-26");
    expect((within(soldOutCard()).getByRole("button", { name: "카톡 글 복사" }) as HTMLButtonElement).disabled).toBe(false);

    const price = priceCard();
    expect(within(price).getByText("변동 없음")).toBeTruthy();
    expect(within(price).getByText(/이 날 가격이 바뀐 상품이 없어 보낼 글이 없어요/)).toBeTruthy();
    expect((within(price).getByRole("button", { name: "카톡 글 복사" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(price).getByRole("link", { name: "페이지 열기" }).getAttribute("href")).toBe("/notices?day=2026-12-26");
    fireEvent.click(within(price).getByRole("button", { name: "링크만 복사" }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith("https://doogofood.site/notices?day=2026-12-26"));

    // 2일 전: 둘 다 없음
    fireEvent.click(dayButton("2일 전"));
    expect(within(soldOutCard()).getByText("품절 없음")).toBeTruthy();
    expect(within(soldOutCard()).getByText(/이 날 품절 처리한 상품이 없어 보낼 글이 없어요/)).toBeTruthy();
    expect((within(soldOutCard()).getByRole("button", { name: "카톡 글 복사" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(priceCard()).getByRole("button", { name: "카톡 글 복사" }) as HTMLButtonElement).disabled).toBe(true);

    // 3일 전: 가격 인상 2개만
    fireEvent.click(dayButton("3일 전"));
    expect(within(priceCard()).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(priceChangeShareText({ day: "2026-12-24", price: { total: 2, up: 2, down: 0, mixed: 0 } }));
    expect(within(priceCard()).getByText("인상 2")).toBeTruthy();
    expect(within(priceCard()).queryByText(/^인하/)).toBeNull();
    expect((within(priceCard()).getByRole("button", { name: "카톡 글 복사" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("품절이 30개를 넘으면 카톡 글에는 30개까지라고 알려 줌", async () => {
    const names = Array.from({ length: 33 }, (_, index) => `품절 상품 ${String(index + 1).padStart(2, "0")}`);
    stubServer(view({ days: [{ day: "2026-12-27", soldOut: names, price: { total: 0, up: 0, down: 0, mixed: 0 } }] }));
    render(<KakaoNoticesAdmin />);
    const soldOut = await screen.findByRole("region", { name: "① 품절 안내 카톡" });

    expect(within(soldOut).getByText("품절 33개")).toBeTruthy();
    expect(within(soldOut).getByText("카톡 글에는 30개까지 · 나머지는 링크에서")).toBeTruthy();
    const text = within(soldOut).getByLabelText("카톡에 붙여 넣을 글").textContent ?? "";
    expect(text).toBe(soldOutShareText({ day: "2026-12-27", names }));
    expect(text).toContain("외 3개는 링크에서 확인해 주세요.");
  });

  it("회원 전용 가격이 켜져 있으면 가격 변동 카톡 글 끝 줄이 '회원 로그인하고 바뀐 가격 확인' + 안내 줄", async () => {
    stubServer(view({ membersOnly: true }));
    render(<KakaoNoticesAdmin />);
    const price = await screen.findByRole("region", { name: "② 가격 변동 안내 카톡" });

    const text = within(price).getByLabelText("카톡에 붙여 넣을 글").textContent ?? "";
    expect(text).toBe(priceChangeShareText({ day: "2026-12-27", price: { total: 3, up: 1, down: 1, mixed: 1 }, membersOnly: true }));
    expect(text).toContain("▶ 회원 로그인하고 바뀐 가격 확인");
    expect(within(price).getByText(/회원 전용 가격이 켜져 있어요/)).toBeTruthy();
    // 품절 안내 글은 회원 전용과 상관없음
    expect(within(soldOutCard()).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(soldOutShareText({ day: "2026-12-27", names: ["부사 사과 5kg", "성주 참외 2kg · 특품"] }));
  });
});

describe("품절·가격 카톡 — 불러오기", () => {
  it("불러오지 못하면 안내 + 다시 불러오기 → 카톡 글", async () => {
    let fail = true;
    api.handler = (path, method) => {
      if (path !== "/catalog/admin/kakao-notices" || method !== "GET") return undefined;
      return fail ? json({ message: "관리자 로그인이 필요해요." }, 401) : json(view());
    };
    render(<KakaoNoticesAdmin />);

    expect(await screen.findByText("품절·가격 카톡을 불러오지 못했어요")).toBeTruthy();
    expect((screen.getByRole("button", { name: /새로 고침|불러오는 중/ }) as HTMLButtonElement).disabled).toBe(true);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByRole("region", { name: "① 품절 안내 카톡" })).toBeTruthy();
    expect(api.calls).toHaveLength(2);
  });

  it("새로 고침: 다시 불러오고 고른 날짜는 그대로 · 고른 날짜가 4일 밖으로 밀리면 오늘", async () => {
    let data = view();
    api.handler = (path, method) => (path === "/catalog/admin/kakao-notices" && method === "GET" ? json(data) : undefined);
    render(<KakaoNoticesAdmin />);
    await screen.findByRole("region", { name: "① 품절 안내 카톡" });

    fireEvent.click(dayButton("어제"));
    // ③ 이미지 칸도 고른 날짜로
    expect(imageCard().getAttribute("data-day")).toBe("2026-12-26");
    expect(imageCard().getAttribute("data-reload")).toBe("0");
    data = view({ days: view().days.map((day) => (day.day === "2026-12-26" ? { ...day, soldOut: ["제주 한라봉 3kg", "꿀고구마 5kg"] } : day)) });
    fireEvent.click(screen.getByRole("button", { name: "새로 고침" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("품절·가격 변동을 새로 불러왔어요."));
    expect(api.calls).toHaveLength(2);
    // '새로 고침'을 누르면 ③ 이미지 칸도 다시 불러오라는 신호가 하나 올라감
    expect(imageCard().getAttribute("data-reload")).toBe("1");
    expect(dayButton("어제").getAttribute("aria-pressed")).toBe("true");
    expect(within(soldOutCard()).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(soldOutShareText({ day: "2026-12-26", names: ["제주 한라봉 3kg", "꿀고구마 5kg"] }));

    // 다음 날이 되어 어제(12.26)가 '2일 전'으로 → 고른 날짜는 그대로 12.26
    data = view({
      today: "2026-12-28",
      days: [
        { day: "2026-12-28", soldOut: ["새 품절 1kg"], price: { total: 1, up: 0, down: 1, mixed: 0 } },
        ...view().days.slice(0, 3)
      ]
    });
    fireEvent.click(screen.getByRole("button", { name: "새로 고침" }));
    await waitFor(() => expect(api.calls).toHaveLength(3));
    await waitFor(() => expect(dayButton("2일 전").getAttribute("aria-pressed")).toBe("true"));
    expect(within(soldOutCard()).getByText("https://doogofood.site/sold-out?day=2026-12-26")).toBeTruthy();

    // 그다음 날: 12.26이 4일 밖 → 오늘
    data = view({
      today: "2026-12-30",
      days: [
        { day: "2026-12-30", soldOut: [], price: { total: 0, up: 0, down: 0, mixed: 0 } },
        { day: "2026-12-29", soldOut: [], price: { total: 0, up: 0, down: 0, mixed: 0 } },
        { day: "2026-12-28", soldOut: ["새 품절 1kg"], price: { total: 1, up: 0, down: 1, mixed: 0 } },
        { day: "2026-12-27", soldOut: [], price: { total: 0, up: 0, down: 0, mixed: 0 } }
      ]
    });
    fireEvent.click(screen.getByRole("button", { name: "새로 고침" }));
    await waitFor(() => expect(api.calls).toHaveLength(4));
    await waitFor(() => expect(dayButton("오늘").getAttribute("aria-pressed")).toBe("true"));
    expect(within(soldOutCard()).getByText("https://doogofood.site/sold-out?day=2026-12-30")).toBeTruthy();
    expect(imageCard().getAttribute("data-day")).toBe("2026-12-30");
    expect(imageCard().getAttribute("data-today")).toBe("2026-12-30");
    expect(imageCard().getAttribute("data-reload")).toBe("3");
  });

  it("새로 고침이 실패하면 알림만 · 보던 카톡 글은 그대로", async () => {
    let fail = false;
    api.handler = (path, method) => {
      if (path !== "/catalog/admin/kakao-notices" || method !== "GET") return undefined;
      return fail ? json({ message: "잠시 뒤 다시 해 주세요." }, 500) : json(view());
    };
    render(<KakaoNoticesAdmin />);
    await screen.findByRole("region", { name: "① 품절 안내 카톡" });

    fail = true;
    fireEvent.click(screen.getByRole("button", { name: "새로 고침" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(screen.getByRole("region", { name: "① 품절 안내 카톡" })).toBeTruthy();
    expect(screen.queryByText("품절·가격 카톡을 불러오지 못했어요")).toBeNull();
  });
});
