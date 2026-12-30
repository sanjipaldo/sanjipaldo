// 관리자 > 공지·팝업 > 추천 상품(2026-12-25 관리자 요청 "오픈채팅 단톡방에 카톡으로 보내는 추천 — 관리자 페이지에서 수정",
// 같은 날 "격주 단위로 — 2주마다 월요일에 보내기", 2026-12-26 "TOP 10으로 — 카테고리는 똑같이 두 묶음" → 묶음마다 10칸,
// 같은 날 세 번째 요청 "농·축·수산물 / 가공식품 / 건강식품 세 묶음 · TOP 10은 회원만" → 묶음 셋 · 회원 전용이면 카톡 글 끝 줄·게시 알림):
// 주간 일정(지금 추천 메뉴 · 다음 보내는 월요일 오전 D-day · 그 회차 만들기) ·
// 카톡 단톡방에 보내기(자동 추천·회차 기간 · 카톡 글/링크 복사 · 게시 전이면 지금 게시하기 · 예정·기간 끝남 · 빠지는 상품) ·
// 회차 목록(게시 켜기/끄기 · 지우기 확인 · 카톡 보내기로 다른 회차 · 지난 회차 더 보기) ·
// 만들기·고치기 창(다음 보내는 월요일 + 자동 추천(묶음마다 TOP 10)으로 채움 · 월요일만 고르기 · 메모·순서·빼기·후보 넣기 · 상품 찾기 ·
// 자동 추천으로 채우기 · 빈 칸 한 줄 · 후보 12개씩 더 보기 · 검사 · 같은 월요일 막음 · 기간 겹침 안내 · 월요일 시작 전 회차는 날짜 그대로 저장 ·
// 닫기 확인) · TOP 10(10칸이 다 차면 넣기·자동 채우기 막힘 · 카톡 글 묶음 머리 'TOP 10' · 회차 목록 사진 묶음마다 4장 + 남은 수) ·
// 2026-12-28 "카톡에는 3개씩만, 그 밑은 점점으로 링크 더보기" → 카톡 글은 묶음마다 3개 + '… 4~10위는 아래 링크에서 더보기' · 안내 칩.
// 2026-12-30 "매주 월요일 오전(점심 전)에 보내는 주 단위로" → 회차는 월요일부터 그 주 일요일까지 일주일 · 다음 보내는 날은 늘 다가오는 월요일 오전 ·
// 자동 추천은 최근 7일 판매 순위(예전 2주 간격 회차도 기간은 한 주로 보임).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isPickMonday, type PickAdminView, type PickCandidate, type PickGroupKey, type PickIssue, type PickProductBrief } from "@repo/shared/monthly-picks";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

type Call = { path: string; method: string; body: unknown };
const api = vi.hoisted(() => ({
  calls: [] as Array<{ path: string; method: string; body: unknown }>,
  handler: null as null | ((path: string, method: string, body: unknown) => Response | undefined)
}));
function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(status < 400 ? { ok: true, data } : { ok: false, error: data }), { status, headers: { "Content-Type": "application/json" } });
}
vi.mock("@/lib/api", () => ({
  apiFetch: vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const raw = init?.body;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw ?? null;
    api.calls.push({ path, method, body });
    return api.handler?.(path, method, body) ?? json({ message: "없는 주소" }, 404);
  })
}));

import { MonthlyPicksAdmin } from "@/pages/admin/MonthlyPicksAdmin";

const NAMES: Record<string, string> = {
  f1: "꿀부사 사과 5kg",
  f2: "제주 감귤 10kg",
  f3: "절임배추 20kg",
  f4: "국내산 생굴 1kg",
  p1: "도라지청 500g",
  p2: "간장게장 1kg",
  p3: "유기농 들기름 300ml",
  p4: "명란젓 500g",
  h1: "6년근 홍삼정 240g",
  h2: "로디올라 60캡슐",
  h3: "프로폴리스 30캡슐"
};

function cand(id: string, group: PickGroupKey, overrides: Partial<PickCandidate> = {}): PickCandidate {
  return {
    productId: id,
    cardKey: `card-${id}`,
    name: NAMES[id] ?? `${id} 상품`,
    optionCount: 1,
    imageUrl: `https://img.example/${id}.jpg`,
    categoryId: group === "fresh" ? "c-fresh" : group === "health" ? "c-health" : "c-food",
    categoryName: group === "fresh" ? "🥕 농산" : group === "health" ? "🚚 국내 건강식품" : "🥫 식품",
    group,
    generalPrice: 12500,
    studentPrice: 11000,
    status: "on_sale",
    twoWeekOrders: 20,
    weekOrders: 5,
    weekRank: 1,
    previousPrice: null,
    inSeason: false,
    reasons: [{ kind: "week_rank", label: "최근 7일 판매 1위" }],
    score: 30,
    ...overrides
  };
}

const FRESH = ["f1", "f2", "f3", "f4"].map((id) => cand(id, "fresh"));
const PROCESSED = ["p1", "p2", "p3", "p4"].map((id) => cand(id, "processed"));
// 건강식품: 국내(🚚 국내 건강식품)와 해외(✈️ 해외 건강식품)가 섞임
const HEALTH = ["h1", "h2", "h3"].map((id) => cand(id, "health", id === "h2" ? { categoryId: "c-health-world", categoryName: "✈️ 해외 건강식품", delivery: "overseas" } : {}));

function brief(id: string, overrides: Partial<PickProductBrief> = {}): PickProductBrief {
  return briefOf([...FRESH, ...PROCESSED, ...HEALTH].find((item) => item.productId === id)!, overrides);
}

function briefOf(source: PickCandidate, overrides: Partial<PickProductBrief> = {}): PickProductBrief {
  return {
    productId: source.productId,
    name: source.name,
    imageUrl: source.imageUrl,
    categoryName: source.categoryName,
    group: source.group,
    status: source.status,
    generalPrice: source.generalPrice,
    studentPrice: source.studentPrice,
    optionCount: source.optionCount,
    ...overrides
  };
}

function issue(id: string, overrides: Partial<PickIssue> = {}): PickIssue {
  return {
    id,
    title: `${Number(id.slice(4, 6))}월 ${Number(id.slice(6, 8))}일 추천`,
    subtitle: "",
    items: [
      { productId: "f1", group: "fresh", note: "" },
      { productId: "f2", group: "fresh", note: "" },
      { productId: "p1", group: "processed", note: "" }
    ],
    published: true,
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    publishedAt: "2026-12-18T00:00:00.000Z",
    updatedBy: "MD 김두고",
    ...overrides
  };
}

function view(overrides: Partial<PickAdminView> = {}): PickAdminView {
  return {
    issues: [],
    products: Object.fromEntries(["f1", "f2", "f3", "f4", "p1", "p2", "p3", "p4", "h1", "h2", "h3"].map((id) => [id, brief(id)])),
    candidates: { fresh: FRESH, processed: PROCESSED, health: HEALTH },
    auto: { fresh: ["f1", "f2", "f3"], processed: ["p1", "p2", "p3"], health: ["h1", "h2"] },
    // 오늘 = 2026-12-25(금) · 월요일 12/21 · 다음 월요일 12/28
    today: "20261225",
    generatedAt: "2026-12-25T00:00:00.000Z",
    sales: { twoWeekFrom: "2026-12-12", weekFrom: "2026-12-19", to: "2026-12-25" },
    ...overrides
  };
}

/** 관리자 화면 서버 흉내: 회차 목록은 저장·게시·지우기에 따라 바뀝니다. */
function stubServer(initial: PickAdminView, extra?: (path: string, method: string, body: unknown) => Response | undefined) {
  let current = initial;
  api.handler = (path, method, body) => {
    const custom = extra?.(path, method, body);
    if (custom) return custom;
    if (path === "/catalog/admin/picks" && method === "GET") return json(current);
    if (path === "/catalog/admin/picks" && method === "POST") {
      const input = body as Pick<PickIssue, "id" | "title" | "subtitle" | "items" | "published">;
      const saved = issue(input.id, { ...input, title: input.title || "지금 가장 잘 나가는 상품만 골랐어요" });
      current = { ...current, issues: [...current.issues, saved] };
      return json({ issue: saved }, 201);
    }
    const published = path.match(/^\/catalog\/admin\/picks\/(\d{8})\/published$/);
    if (published && method === "PUT") {
      const found = current.issues.find((item) => item.id === published[1])!;
      const updated = { ...found, published: (body as { published: boolean }).published };
      current = { ...current, issues: current.issues.map((item) => (item.id === updated.id ? updated : item)) };
      return json({ issue: updated });
    }
    const one = path.match(/^\/catalog\/admin\/picks\/(\d{8})$/);
    if (one && method === "PUT") {
      const input = body as Pick<PickIssue, "id" | "title" | "subtitle" | "items" | "published">;
      const updated = issue(input.id, { ...input });
      current = { ...current, issues: [...current.issues.filter((item) => item.id !== one[1]), updated] };
      return json({ issue: updated });
    }
    if (one && method === "DELETE") {
      current = { ...current, issues: current.issues.filter((item) => item.id !== one[1]) };
      return json({ removed: true });
    }
    return undefined;
  };
}

function stubClipboard(writeText: (text: string) => Promise<void>) {
  const mock = vi.fn(writeText);
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: { writeText: mock } });
  return mock;
}

function shareCard() {
  return screen.getByRole("region", { name: "카톡 단톡방에 보내기" });
}

/** 주간 일정 칸(지금 추천 메뉴 · 다음 보내는 날 월요일 오전) */
function schedule() {
  return screen.getByRole("group", { name: "주간 일정" });
}

/** 회차 목록 줄: 기간 글자("12.21(월) ~ 12.27(일)")로 찾음 */
function rowOf(periodText: string) {
  return screen.getByText(periodText).closest("li") as HTMLElement;
}

function roundSelect(dialog: HTMLElement) {
  return within(dialog).getByLabelText(/회차\(월요일부터 일주일\)/) as HTMLSelectElement;
}

function optionText(select: HTMLSelectElement, value: string) {
  return Array.from(select.options).find((option) => option.value === value)?.textContent ?? null;
}

async function waitLoaded() {
  // 불러온 뒤에만 카톡 보내기 칸이 보임
  return screen.findByRole("region", { name: "카톡 단톡방에 보내기" });
}

async function openNewEditor() {
  // 불러오기 전에는 '새 회차'가 막혀 있어, 카톡 보내기 칸(불러온 뒤에만)이 보일 때까지 기다림
  await waitLoaded();
  fireEvent.click(screen.getByRole("button", { name: "새 회차" }));
  return screen.findByRole("dialog");
}

function groupOf(dialog: HTMLElement, label: string) {
  return within(dialog).getByRole("region", { name: label });
}

function slotNames(group: HTMLElement) {
  return Array.from(group.querySelectorAll(".mpa-slot:not(.is-empty) .mpa-slot-main strong")).map((node) => node.textContent);
}

beforeEach(() => {
  api.calls = [];
  api.handler = null;
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window.navigator as unknown as Record<string, unknown>).clipboard;
  delete (document as unknown as Record<string, unknown>).execCommand;
  document.body.style.overflow = "";
});

describe("추천 상품 — 주간 일정", () => {
  it("회차가 없으면 지금 추천 메뉴 = 자동 추천 · 다음 보내는 날 = 다가오는 월요일 오전(D-3) · 그 회차 만들기", async () => {
    stubServer(view());
    render(<MonthlyPicksAdmin />);
    await waitLoaded();

    const box = schedule();
    expect(within(box).getByText("자동 추천")).toBeTruthy();
    expect(within(box).getByText(/최근 7일 판매 순위로 고른 묶음마다 TOP 10/)).toBeTruthy();
    expect(within(box).getByText("D-3")).toBeTruthy();
    expect(within(box).getByText("12월 28일(월) 오전")).toBeTruthy();
    expect(within(box).getByText("점심 전")).toBeTruthy();
    expect(within(box).getByText("아직 이 회차가 없어요")).toBeTruthy();

    fireEvent.click(within(box).getByRole("button", { name: "12.28(월) 회차 만들기" }));
    const dialog = await screen.findByRole("dialog");
    expect(roundSelect(dialog).value).toBe("20261228");
  });

  it("월요일에 시작한 회차: 오늘 점심 전에 보내라는 안내 · 카톡 보내기 칸은 그 회차 · 다음 보내는 날은 다음 주 월요일 오전(D-7)", async () => {
    stubServer(view({ today: "20261228", issues: [issue("20261228"), issue("20261221")] }));
    render(<MonthlyPicksAdmin />);
    const card = await waitLoaded();

    const box = schedule();
    expect(within(box).getByText("12.28(월) ~ 1.3(일) 회차")).toBeTruthy();
    expect(within(box).getByText("오늘 시작했어요 · 오늘 점심 전에 카톡으로 보내 주세요")).toBeTruthy();
    expect(within(box).getByText("D-7")).toBeTruthy();
    expect(within(box).getByText("1월 4일(월) 오전")).toBeTruthy();
    expect(within(card).getByText("12.28(월) ~ 1.3(일) 회차")).toBeTruthy();
    expect(within(card).getByText("지금 추천 메뉴")).toBeTruthy();
    expect(within(rowOf("12.28(월) ~ 1.3(일)")).getByText("지금 추천 메뉴")).toBeTruthy();
    // 앞 회차(12/21~12/27)는 기간이 끝남
    expect(within(rowOf("12.21(월) ~ 12.27(일)")).getByText("기간 끝남")).toBeTruthy();

    fireEvent.click(within(box).getByRole("button", { name: "1.4(월) 회차 만들기" }));
    const dialog = await screen.findByRole("dialog");
    expect(roundSelect(dialog).value).toBe("20270104");
  });

  it("월요일인데 오늘 시작하는 회차가 없으면 다음 보내는 날 '오늘'", async () => {
    stubServer(view({ today: "20261228" }));
    render(<MonthlyPicksAdmin />);
    await waitLoaded();

    const box = schedule();
    const dday = within(box).getByText("오늘");
    expect(dday.className).toContain("is-today");
    expect(within(box).getByText("12월 28일(월) 오전")).toBeTruthy();
    expect(within(box).getByRole("button", { name: "12.28(월) 회차 만들기" })).toBeTruthy();
  });
});

describe("추천 상품 — 카톡 단톡방에 보내기", () => {
  it("회차가 없으면 자동 추천으로 카톡 글(오늘 날짜 · 묶음 머리 'TOP n' · 운영 주소) · 카톡 글/링크 복사 · 빈 목록 안내", async () => {
    stubServer(view());
    const writeText = stubClipboard(async () => undefined);
    render(<MonthlyPicksAdmin />);

    expect(await screen.findByText("아직 만든 회차가 없어요")).toBeTruthy();
    expect(api.calls[0]).toMatchObject({ path: "/catalog/admin/picks", method: "GET" });
    const card = shareCard();
    expect(within(card).getByText("자동 추천")).toBeTruthy();
    expect(within(card).getByText("자동 추천 · 최근 7일 판매 순위")).toBeTruthy();
    expect(within(schedule()).getByText("자동 추천")).toBeTruthy();

    const message = [
      "[두고푸드 PICK] 12.25(금) 추천 상품",
      "지금 가장 잘 나가는 상품만 골랐어요",
      "",
      "■ 농·축·수산물 TOP 3",
      "1. 꿀부사 사과 5kg",
      "2. 제주 감귤 10kg",
      "3. 절임배추 20kg",
      "",
      "■ 가공식품 TOP 3",
      "1. 도라지청 500g",
      "2. 간장게장 1kg",
      "3. 유기농 들기름 300ml",
      "",
      "■ 건강식품 TOP 2",
      "1. 6년근 홍삼정 240g",
      "2. 로디올라 60캡슐",
      "",
      "▶ 가격·옵션·배송 확인",
      "https://doogofood.site/pick"
    ].join("\n");
    expect(within(card).getByLabelText("카톡에 붙여 넣을 글").textContent).toBe(message);
    // 묶음마다 3개 이하라 다 들어감 → '… 더보기' 줄·안내 칩 없음
    expect(message).not.toContain("더보기");
    expect(within(card).queryByText(/카톡 글에는 묶음마다/)).toBeNull();
    expect(within(card).getByRole("link", { name: "페이지 열기" }).getAttribute("href")).toBe("/pick");

    fireEvent.click(within(card).getByRole("button", { name: "카톡 글 복사" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("카톡 글을 복사했어요. 단톡방에 붙여 넣어 주세요."));
    expect(writeText).toHaveBeenLastCalledWith(message);

    fireEvent.click(within(card).getByRole("button", { name: "링크만 복사" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("링크를 복사했어요."));
    expect(writeText).toHaveBeenLastCalledWith("https://doogofood.site/pick");
  });

  it("클립보드가 막히면 예전 방식으로 복사 · 그것도 안 되면 직접 복사 안내", async () => {
    stubServer(view());
    stubClipboard(async () => { throw new Error("blocked"); });
    const execCommand = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    render(<MonthlyPicksAdmin />);
    const button = await screen.findByRole("button", { name: "링크만 복사" });

    fireEvent.click(button);
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("링크를 복사했어요."));
    expect(execCommand).toHaveBeenCalledWith("copy");

    fireEvent.click(button);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("복사하지 못했어요. 글을 길게 눌러 직접 복사해 주세요."));
    // 복사용으로 잠깐 넣은 글 칸은 남기지 않음
    expect(document.querySelectorAll("textarea")).toHaveLength(0);
  });

  it("처음에는 지금 회차 · '카톡 보내기'로 기간이 끝난 회차 · 공개 단가표에 없는 상품은 카톡 글에서 빠지고 품절·숨김 경고", async () => {
    const older = issue("20261207", {
      title: "지난 회차 추천",
      items: [
        { productId: "f1", group: "fresh", note: "" },
        { productId: "f4", group: "fresh", note: "" },
        { productId: "p2", group: "processed", note: "" }
      ]
    });
    stubServer(view({
      issues: [issue("20261221"), older],
      products: { ...view().products, f4: brief("f4", { status: "hidden" }), p2: brief("p2", { status: "sold_out" }) }
    }));
    render(<MonthlyPicksAdmin />);
    const card = await waitLoaded();
    // 다음 보내는 회차(12/28)가 아직 없어 오늘이 든 회차(12/21~12/27)
    expect(within(card).getByText("12.21(월) ~ 12.27(일) 회차")).toBeTruthy();
    expect(within(card).getByText("지금 추천 메뉴")).toBeTruthy();
    expect(within(schedule()).getByText("12월 28일(월) 오전")).toBeTruthy();

    const row = rowOf("12.7(월) ~ 12.13(일)");
    expect(within(row).getByText("품절 1")).toBeTruthy();
    expect(within(row).getByText("공개 안 됨 1")).toBeTruthy();
    expect(within(row).getByText("기간 끝남")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "카톡 보내기" }));

    expect(within(card).getByText("12.7(월) ~ 12.13(일) 회차")).toBeTruthy();
    expect(within(card).getByText("지난 회차 추천")).toBeTruthy();
    expect(within(card).getByText("기간 끝남")).toBeTruthy();
    expect(within(card).getByText(/이 회차 기간\(12\.7\(월\) ~ 12\.13\(일\)\)이 끝나 추천 메뉴에는 보이지 않아요/)).toBeTruthy();
    const bubble = within(card).getByLabelText("카톡에 붙여 넣을 글").textContent ?? "";
    expect(bubble.split("\n").slice(0, 2)).toEqual(["[두고푸드 PICK] 12.7(월) ~ 12.13(일) 추천 상품", "지난 회차 추천"]);
    expect(bubble).toContain("1. 꿀부사 사과 5kg");
    expect(bubble).not.toContain("국내산 생굴 1kg");
    expect(bubble).toContain("1. 간장게장 1kg");
    expect(bubble.endsWith("https://doogofood.site/pick?set=20261207")).toBe(true);
    expect(within(card).getByRole("note").textContent).toContain("공개 단가표에 없는 상품 1개는 추천 페이지·카톡 글에서 빠져요.");
    expect(within(card).getByRole("note").textContent).toContain("품절·시즌 종료 상품 1개가 있어요.");
    expect(row.className).toContain("is-target");
  });
});

describe("추천 상품 — 회원 전용(셀러 회원 › 공개 화면 잠금 '추천 상품')", () => {
  it("켜져 있으면 카톡 글 끝 줄 '회원 로그인하고 …' · 안내 줄 · 게시 알림도 '회원이 로그인하면' · 꺼져 있으면 예전 그대로", async () => {
    stubServer(view({ membersOnly: true, issues: [issue("20261228", { published: false })] }));
    render(<MonthlyPicksAdmin />);
    const card = await waitLoaded();
    expect(within(card).getByText("12.28(월) ~ 1.3(일) 회차")).toBeTruthy();
    const lines = (within(card).getByLabelText("카톡에 붙여 넣을 글").textContent ?? "").split("\n");
    expect(lines.slice(-2)).toEqual(["▶ 회원 로그인하고 가격·옵션·배송 확인", "https://doogofood.site/pick?set=20261228"]);
    expect(within(card).getByText(/회원 전용으로 켜져 있어요\. 링크를 연 사람은 로그인·회원가입을 해야 상품이 보이고/)).toBeTruthy();

    fireEvent.click(within(card).getByRole("button", { name: "지금 게시하기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.28(월) ~ 1.3(일) 회차를 게시했어요. 이제 링크로 회원이 로그인하면 볼 수 있어요."));
    cleanup();

    stubServer(view({ membersOnly: false }));
    render(<MonthlyPicksAdmin />);
    const open = await waitLoaded();
    expect(within(open).getByLabelText("카톡에 붙여 넣을 글").textContent?.split("\n").slice(-2)[0]).toBe("▶ 가격·옵션·배송 확인");
    expect(within(open).queryByText(/회원 전용으로 켜져 있어요/)).toBeNull();
  });
});

describe("추천 상품 — 회차 목록", () => {
  it("다음 회차(게시 전)는 '지금 게시하기' · 게시해도 시작 월요일까지는 지금 회차 · 스위치로 게시 끄기 → 자동 추천 · 지우기는 확인 뒤", async () => {
    stubServer(view({ issues: [issue("20261228", { published: false }), issue("20261221")] }));
    render(<MonthlyPicksAdmin />);
    const card = await waitLoaded();

    // 지금 추천 메뉴 = 오늘(12/25)이 든 게시 회차 12/21~12/27 · 다음 보내는 날 = 12/28 월요일 오전(만들어 둔 회차)
    const box = schedule();
    expect(within(box).getByText("12.21(월) ~ 12.27(일) 회차")).toBeTruthy();
    expect(within(box).getByText("12월 27일(일)까지 보여요")).toBeTruthy();
    expect(within(box).getByText("D-3")).toBeTruthy();
    expect(within(box).getByText("12월 28일(월) 오전")).toBeTruthy();
    expect(within(box).getByText("회차를 만들어 뒀어요 · 아직 게시 전")).toBeTruthy();
    expect(within(box).getByRole("button", { name: "카톡 보내기" })).toBeTruthy();
    expect(within(rowOf("12.21(월) ~ 12.27(일)")).getByText("지금 추천 메뉴")).toBeTruthy();
    expect(within(rowOf("12.28(월) ~ 1.3(일)")).getByText("예정")).toBeTruthy();

    // 카톡 보내기 칸은 다음 보내는 회차
    expect(within(card).getByText("12.28(월) ~ 1.3(일) 회차")).toBeTruthy();
    expect(within(card).getByText("게시 전")).toBeTruthy();
    expect(within(card).getByText("예정")).toBeTruthy();
    expect(within(card).getByText("12월 28일(월)부터 추천 메뉴에 보여요. 링크로는 지금도 볼 수 있어요.")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "페이지 열기" }).getAttribute("href")).toBe("/pick?set=20261228&preview=1");

    fireEvent.click(within(card).getByRole("button", { name: "지금 게시하기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.28(월) ~ 1.3(일) 회차를 게시했어요. 이제 링크로 누구나 볼 수 있어요."));
    expect(api.calls.find((call) => call.method === "PUT")).toMatchObject({ path: "/catalog/admin/picks/20261228/published", body: { published: true } });
    expect(within(schedule()).getByText("회차 준비 완료 · 12.28(월) ~ 1.3(일) 게시 중")).toBeTruthy();
    expect(within(schedule()).getByText("12.21(월) ~ 12.27(일) 회차")).toBeTruthy();
    expect(within(shareCard()).queryByRole("button", { name: "지금 게시하기" })).toBeNull();

    fireEvent.click(screen.getByRole("switch", { name: "12.21(월) ~ 12.27(일) 회차 게시" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.21(월) ~ 12.27(일) 회차 게시를 껐어요. 관리자 미리보기에서만 보여요."));
    const puts = api.calls.filter((call) => call.method === "PUT");
    expect(puts[puts.length - 1]).toMatchObject({ path: "/catalog/admin/picks/20261221/published", body: { published: false } });
    expect(rowOf("12.21(월) ~ 12.27(일)").className).toContain("is-off");
    // 오늘이 든 게시 회차가 없으니 추천 메뉴는 자동 추천 · 다음 보내는 날은 그대로 12/28(D-3)
    expect(within(schedule()).getByText("자동 추천")).toBeTruthy();
    expect(within(schedule()).getByText("D-3")).toBeTruthy();
    expect(within(rowOf("12.21(월) ~ 12.27(일)")).queryByText("지금 추천 메뉴")).toBeNull();

    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirm);
    fireEvent.click(screen.getByRole("button", { name: "12.21(월) ~ 12.27(일) 회차 지우기" }));
    expect(api.calls.some((call) => call.method === "DELETE")).toBe(false);
    expect(confirm.mock.calls[0]?.[0]).toContain("되돌릴 수 없어요");
    fireEvent.click(screen.getByRole("button", { name: "12.21(월) ~ 12.27(일) 회차 지우기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("회차를 지웠어요."));
    expect(api.calls.find((call) => call.method === "DELETE")?.path).toBe("/catalog/admin/picks/20261221");
    expect(screen.queryByText("12.21(월) ~ 12.27(일)")).toBeNull();
  });

  it("최근 8개만 보이고 '지난 회차 N개 더 보기' · 회차 날짜 칸은 그 회차 페이지", async () => {
    // 예전 2주 간격 회차도 기간은 한 주(월~일)
    const days = ["20261221", "20261207", "20261123", "20261109", "20261026", "20261012", "20260928", "20260914", "20260831", "20260817"];
    stubServer(view({ issues: days.map((id) => issue(id)) }));
    render(<MonthlyPicksAdmin />);
    const link = await screen.findByRole("link", { name: "12.21(월) ~ 12.27(일) 회차 페이지 열기" });
    expect(link.getAttribute("href")).toBe("/pick?set=20261221");

    const list = document.querySelector(".spa-list") as HTMLElement;
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
    fireEvent.click(screen.getByRole("button", { name: "지난 회차 2개 더 보기" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    expect(within(list).getByRole("link", { name: "8.17(월) ~ 8.23(일) 회차 페이지 열기" }).getAttribute("href")).toBe("/pick?set=20260817");
    fireEvent.click(screen.getByRole("button", { name: "최근 회차만 보기" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(8);
  });

  it("불러오지 못하면 까닭과 '다시 불러오기'", async () => {
    let fail = true;
    api.handler = (path) => {
      if (path !== "/catalog/admin/picks") return undefined;
      if (fail) {
        fail = false;
        return json({ code: "DB", message: "잠시 뒤 다시 해 주세요." }, 500);
      }
      return json(view());
    };
    render(<MonthlyPicksAdmin />);
    expect(await screen.findByText("추천 상품을 불러오지 못했어요")).toBeTruthy();
    expect(screen.getByText("잠시 뒤 다시 해 주세요.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "새 회차" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(await screen.findByText("아직 만든 회차가 없어요")).toBeTruthy();
  });
});

describe("추천 상품 — 만들기·고치기 창", () => {
  it("새 회차는 다음 보내는 월요일 + 자동 추천(묶음마다 TOP 10, 후보가 적으면 있는 만큼)으로 채워 열림 → 메모·순서·빼고 후보 넣기 → 만들기(POST) → 목록·카톡 글이 새 회차로", async () => {
    stubServer(view());
    render(<MonthlyPicksAdmin />);
    const dialog = await openNewEditor();
    expect(within(dialog).getByRole("heading", { name: "새 추천 회차" })).toBeTruthy();
    const select = roundSelect(dialog);
    expect(select.value).toBe("20261228");
    expect(within(dialog).getByText("링크 /pick?set=20261228 · 추천 메뉴 12월 28일(월) ~ 1월 3일(일)")).toBeTruthy();
    // 고르기 칸 = 이번 주 월요일 2주 전(12/7)부터 12주 뒤(3/15)까지 월요일만
    const values = Array.from(select.options).map((option) => option.value);
    expect(values.every((value) => isPickMonday(value))).toBe(true);
    expect([values[0], values[values.length - 1], values.length]).toEqual(["20261207", "20270315", 15]);
    expect(optionText(select, "20261228")).toBe("12.28(월) ~ 1.3(일) · 다음 보내는 날");
    expect(optionText(select, "20261207")).toBe("12.7(월) ~ 12.13(일) · 끝난 기간");

    const fresh = groupOf(dialog, "농·축·수산물");
    const processed = groupOf(dialog, "가공식품");
    const health = groupOf(dialog, "건강식품");
    expect(slotNames(fresh)).toEqual(["꿀부사 사과 5kg", "제주 감귤 10kg", "절임배추 20kg"]);
    expect(slotNames(processed)).toEqual(["도라지청 500g", "간장게장 1kg", "유기농 들기름 300ml"]);
    // 건강식품: 자동 추천 2개(후보 3개) · 국내·해외 건강식품을 함께 고름
    expect(slotNames(health)).toEqual(["6년근 홍삼정 240g", "로디올라 60캡슐"]);
    expect(within(health).getByRole("heading", { level: 3 }).textContent).toContain("2/10");
    expect((within(health).getByRole("button", { name: "프로폴리스 30캡슐 넣기" }) as HTMLButtonElement).disabled).toBe(false);
    expect(within(fresh).getByRole("heading", { level: 3 }).textContent).toContain("3/10");
    expect(within(dialog).getByText(/10가지씩\(TOP 10\) 골라요/)).toBeTruthy();
    // 칸이 남으면(3/10) 빈 칸은 한 줄로 모아 보이고, 후보 넣기·자동 채우기는 열림 · 이미 넣은 상품은 '넣음'
    expect(fresh.querySelectorAll(".mpa-slot.is-empty")).toHaveLength(1);
    expect(within(fresh).getByText("빈 칸 7개(4~10위) — 아래 후보나 상품 찾기에서 넣어 주세요")).toBeTruthy();
    expect((within(fresh).getByRole("button", { name: "국내산 생굴 1kg 넣기" }) as HTMLButtonElement).disabled).toBe(false);
    expect((within(fresh).getByRole("button", { name: "자동 추천으로 채우기" }) as HTMLButtonElement).disabled).toBe(false);
    expect((within(fresh).getByRole("button", { name: "꿀부사 사과 5kg 넣음" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(fresh).getAllByText("최근 7일 판매 1위").length).toBeGreaterThan(0);
    expect(within(fresh).getByText(/판매 순위 12월 19일~12월 25일 기준/)).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("꿀부사 사과 5kg 한 줄 메모"), { target: { value: "이번 주 가장 많이 나간 상품" } });
    fireEvent.click(within(fresh).getByRole("button", { name: "절임배추 20kg 위로" }));
    expect(slotNames(fresh)).toEqual(["꿀부사 사과 5kg", "절임배추 20kg", "제주 감귤 10kg"]);
    expect((within(fresh).getByRole("button", { name: "꿀부사 사과 5kg 위로" }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(fresh).getByRole("button", { name: "제주 감귤 10kg 아래로" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(within(processed).getByRole("button", { name: "유기농 들기름 300ml 빼기" }));
    expect(within(processed).getByRole("heading", { level: 3 }).textContent).toContain("2/10");
    expect(within(processed).getByText("빈 칸 8개(3~10위) — 아래 후보나 상품 찾기에서 넣어 주세요")).toBeTruthy();
    fireEvent.click(within(processed).getByRole("button", { name: "명란젓 500g 넣기" }));
    expect(slotNames(processed)).toEqual(["도라지청 500g", "간장게장 1kg", "명란젓 500g"]);

    fireEvent.change(within(dialog).getByPlaceholderText("지금 가장 잘 나가는 상품만 골랐어요"), { target: { value: "연말연시 추천" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "회차 만들기" }));

    await waitFor(() => expect(api.calls.some((call) => call.method === "POST")).toBe(true));
    const post = api.calls.find((call) => call.method === "POST") as Call;
    expect(post.path).toBe("/catalog/admin/picks");
    expect(post.body).toEqual({
      id: "20261228",
      title: "연말연시 추천",
      subtitle: "",
      published: true,
      items: [
        { productId: "f1", group: "fresh", note: "이번 주 가장 많이 나간 상품" },
        { productId: "f3", group: "fresh", note: "" },
        { productId: "f2", group: "fresh", note: "" },
        { productId: "p1", group: "processed", note: "" },
        { productId: "p2", group: "processed", note: "" },
        { productId: "p4", group: "processed", note: "" },
        { productId: "h1", group: "health", note: "" },
        { productId: "h2", group: "health", note: "" }
      ]
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toastMock.success).toHaveBeenCalledWith("12.28(월) ~ 1.3(일) 회차를 만들었어요. 위 '카톡 단톡방에 보내기'에서 카톡 글을 복사해 보내 주세요.");

    // 저장 뒤 목록을 다시 읽고, 카톡 보내기 칸이 새 회차로 · 다음 보내는 날 칸은 '준비 완료'
    expect(await within(shareCard()).findByText("12.28(월) ~ 1.3(일) 회차")).toBeTruthy();
    const bubble = within(shareCard()).getByLabelText("카톡에 붙여 넣을 글").textContent ?? "";
    expect(bubble.split("\n").slice(0, 7)).toEqual([
      "[두고푸드 PICK] 12.28(월) ~ 1.3(일) 추천 상품",
      "연말연시 추천",
      "",
      "■ 농·축·수산물 TOP 3",
      "1. 꿀부사 사과 5kg",
      "2. 절임배추 20kg",
      "3. 제주 감귤 10kg"
    ]);
    expect(bubble).toContain("3. 명란젓 500g");
    expect(bubble).toContain("■ 건강식품 TOP 2\n1. 6년근 홍삼정 240g\n2. 로디올라 60캡슐");
    expect(bubble.endsWith("https://doogofood.site/pick?set=20261228")).toBe(true);
    const row = rowOf("12.28(월) ~ 1.3(일)");
    expect(within(row).getByText("농·축·수산물 3/10")).toBeTruthy();
    expect(within(row).getByText("가공식품 3/10")).toBeTruthy();
    expect(within(row).getByText("건강식품 2/10")).toBeTruthy();
    // 회차 목록 사진: 묶음마다 4장까지(여기서는 3 + 3 + 2장) · 남은 수 없음
    expect(row.querySelectorAll(".mpa-row-thumbs img")).toHaveLength(8);
    expect(row.querySelector(".mpa-row-thumbs .is-more")).toBeNull();
    expect(within(row).getByText("예정")).toBeTruthy();
    expect(within(schedule()).getByText("회차 준비 완료 · 12.28(월) ~ 1.3(일) 게시 중")).toBeTruthy();
  });

  it("고치기: 같은 월요일 회차가 있으면 막음 · 다른 월요일로 옮기면 링크 안내(한 주 회차라 월요일 회차끼리는 기간이 겹치지 않음) · 저장은 원래 날짜 주소로 PUT", async () => {
    stubServer(view({ issues: [issue("20261221"), issue("20261207", { subtitle: "지난 회차 소개" })] }));
    render(<MonthlyPicksAdmin />);
    await waitLoaded();

    fireEvent.click(within(rowOf("12.7(월) ~ 12.13(일)")).getByRole("button", { name: "고치기" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "12.7(월) ~ 12.13(일) 회차 고치기" })).toBeTruthy();
    expect(slotNames(groupOf(dialog, "농·축·수산물"))).toEqual(["꿀부사 사과 5kg", "제주 감귤 10kg"]);
    expect(slotNames(groupOf(dialog, "가공식품"))).toEqual(["도라지청 500g"]);
    // 이 회차에 건강식품은 없음 · 빈 칸 한 줄
    expect(slotNames(groupOf(dialog, "건강식품"))).toEqual([]);
    expect(within(groupOf(dialog, "건강식품")).getByText("빈 칸 10개(1~10위) — 아래 후보나 상품 찾기에서 넣어 주세요")).toBeTruthy();

    const select = roundSelect(dialog);
    expect(select.value).toBe("20261207");
    expect(optionText(select, "20261221")).toBe("12.21(월) ~ 12.27(일) · 이미 있음");
    // 지금 회차(12/21~12/27) 다음 월요일
    expect(optionText(select, "20261228")).toBe("12.28(월) ~ 1.3(일) · 다음 보내는 날");

    fireEvent.change(select, { target: { value: "20261221" } });
    expect(within(dialog).getByText(/이 월요일에 시작하는 회차가 이미 있어요/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "고친 내용 저장" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("같은 월요일에 시작하는 회차가 이미 있어요. 그 회차를 고치거나 다른 월요일을 골라 주세요."));
    expect(api.calls.some((call) => call.method === "PUT")).toBe(false);

    fireEvent.change(select, { target: { value: "20261214" } });
    expect(within(dialog).getByText(/월요일을 바꾸면 링크가 \/pick\?set=20261214/)).toBeTruthy();
    // 12/14~12/20은 12/21 회차와 겹치지 않음
    expect(within(dialog).queryByText(/기간이 겹쳐요/)).toBeNull();
    fireEvent.change(within(dialog).getByDisplayValue("지난 회차 소개"), { target: { value: "이번 주 잘 나간 상품" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "고친 내용 저장" }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.14(월) ~ 12.20(일) 회차를 고쳤어요."));
    const put = api.calls.find((call) => call.method === "PUT") as Call;
    expect(put.path).toBe("/catalog/admin/picks/20261207");
    expect(put.body).toMatchObject({ id: "20261214", title: "12월 7일 추천", subtitle: "이번 주 잘 나간 상품", published: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("12.14(월) ~ 12.20(일)")).toBeTruthy();
    expect(screen.queryByText("12.7(월) ~ 12.13(일)")).toBeNull();
  });

  it("월요일 시작 전에 만든 회차(목요일)는 날짜 그대로 저장 · 다음 월요일 회차와 기간 겹침 안내 · 월요일로 옮겼다가 되돌릴 수 있음 · 고르기 칸은 그 날짜 말고 월요일만", async () => {
    stubServer(view({ issues: [issue("20261224", { title: "지난주 추천" }), issue("20261228")] }));
    render(<MonthlyPicksAdmin />);
    await waitLoaded();

    // 예전 회차도 한 주 기간으로 · 오늘(12/25)이 기간(12/24~12/30) 안이라 지금 추천 메뉴 · 다음 보내는 날 = 기간 안의 다음 월요일 12/28(월요일을 건너뛰지 않음)
    expect(within(schedule()).getByText("12.24(목) ~ 12.30(수) 회차")).toBeTruthy();
    expect(within(schedule()).getByText("12월 28일(월) 오전")).toBeTruthy();
    expect(within(rowOf("12.24(목) ~ 12.30(수)")).getByText("지금 추천 메뉴")).toBeTruthy();

    fireEvent.click(within(rowOf("12.24(목) ~ 12.30(수)")).getByRole("button", { name: "고치기" }));
    let dialog = await screen.findByRole("dialog");
    let select = roundSelect(dialog);
    expect(select.value).toBe("20261224");
    expect(Array.from(select.options).map((option) => option.value).filter((value) => !isPickMonday(value))).toEqual(["20261224"]);
    expect(optionText(select, "20261224")).toBe("12.24(목) ~ 12.30(수) · 예전 날짜");
    expect(optionText(select, "20261228")).toBe("12.28(월) ~ 1.3(일) · 다음 보내는 날 · 이미 있음");
    expect(within(dialog).getByText("월요일 시작 전에 만든 회차예요. 이 날짜 그대로 저장할 수 있어요.")).toBeTruthy();
    // 예전 회차 기간(12/24~12/30)이 다음 월요일 회차(12/28~1/3)와 겹침
    expect(within(dialog).getByText("12.28(월) ~ 1.3(일) 회차와 기간이 겹쳐요. 겹치는 날에는 늦게 시작한 회차가 추천 메뉴에 보여요.")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "고친 내용 저장" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.24(목) ~ 12.30(수) 회차를 고쳤어요."));
    let put = api.calls.find((call) => call.method === "PUT") as Call;
    expect(put.path).toBe("/catalog/admin/picks/20261224");
    expect(put.body).toMatchObject({ id: "20261224", title: "지난주 추천" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(within(rowOf("12.24(목) ~ 12.30(수)")).getByRole("button", { name: "고치기" }));
    dialog = await screen.findByRole("dialog");
    select = roundSelect(dialog);
    fireEvent.change(select, { target: { value: "20261221" } });
    expect(within(dialog).getByText(/월요일을 바꾸면 링크가 \/pick\?set=20261221/)).toBeTruthy();
    expect(within(dialog).queryByText(/월요일 시작 전에 만든 회차예요/)).toBeNull();
    // 월요일(12/21~12/27)로 옮기면 12/28 회차와 겹치지 않음
    expect(within(dialog).queryByText(/기간이 겹쳐요/)).toBeNull();
    // 원래 날짜는 고르기 칸에 남아 되돌릴 수 있음
    expect(optionText(select, "20261224")).toBe("12.24(목) ~ 12.30(수) · 예전 날짜");
    fireEvent.change(select, { target: { value: "20261224" } });
    expect(within(dialog).getByText("월요일 시작 전에 만든 회차예요. 이 날짜 그대로 저장할 수 있어요.")).toBeTruthy();
    fireEvent.change(select, { target: { value: "20261221" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "고친 내용 저장" }));

    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.21(월) ~ 12.27(일) 회차를 고쳤어요."));
    const puts = api.calls.filter((call) => call.method === "PUT");
    put = puts[puts.length - 1] as Call;
    expect(put.path).toBe("/catalog/admin/picks/20261224");
    expect(put.body).toMatchObject({ id: "20261221" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("12.21(월) ~ 12.27(일)")).toBeTruthy();
    expect(screen.queryByText("12.24(목) ~ 12.30(수)")).toBeNull();
  });

  it("상품 찾기(판매중이 아닌 상품도) → 묶음 표시 · 같은 옵션 묶음 상품은 '넣음' · 찾은 상품 넣어 저장", async () => {
    const soldOutOyster = cand("s1", "fresh", { name: "통영 굴 2kg", status: "sold_out", reasons: [], twoWeekOrders: 0 });
    const sameCard = cand("s2", "fresh", { name: "꿀부사 사과 10kg", cardKey: "card-f1" });
    stubServer(view(), (path) => (path.startsWith("/catalog/admin/picks/candidates") ? json({ items: [soldOutOyster, sameCard] }) : undefined));
    render(<MonthlyPicksAdmin />);
    const dialog = await openNewEditor();
    const fresh = groupOf(dialog, "농·축·수산물");
    fireEvent.click(within(fresh).getByRole("button", { name: "절임배추 20kg 빼기" }));

    fireEvent.change(within(dialog).getByRole("searchbox", { name: "추천할 상품 찾기" }), { target: { value: "굴" } });
    expect(within(dialog).getByText("찾는 중…")).toBeTruthy();
    const found = await within(dialog).findByRole("button", { name: "통영 굴 2kg 넣기" });
    expect(api.calls.filter((call) => call.path.startsWith("/catalog/admin/picks/candidates")).map((call) => call.path)).toEqual([`/catalog/admin/picks/candidates?q=${encodeURIComponent("굴")}`]);
    const results = dialog.querySelector(".mpa-search-results") as HTMLElement;
    expect(within(results).getAllByText("농·축·수산물").length).toBe(2);
    expect(within(results).getByText("품절")).toBeTruthy();
    expect((within(results).getByRole("button", { name: "꿀부사 사과 10kg 넣음" }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(found);
    expect(slotNames(fresh)).toEqual(["꿀부사 사과 5kg", "제주 감귤 10kg", "통영 굴 2kg"]);
    const slot = Array.from(fresh.querySelectorAll(".mpa-slot")).find((node) => node.textContent?.includes("통영 굴 2kg")) as HTMLElement;
    expect(slot.className).toContain("is-off");
    expect(within(slot).getByText("품절")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "찾기 지우기" }));
    expect(dialog.querySelector(".mpa-search-results")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "회차 만들기" }));
    await waitFor(() => expect(api.calls.some((call) => call.method === "POST")).toBe(true));
    const post = api.calls.find((call) => call.method === "POST") as Call;
    expect((post.body as { items: Array<{ productId: string }> }).items.map((item) => item.productId)).toEqual(["f1", "f2", "s1", "p1", "p2", "p3", "h1", "h2"]);
  });

  it("상품을 모두 빼면 저장하지 않고 안내 · '자동 추천으로 채우기' · 저장하지 않은 내용이 있으면 닫기 전에 물어봄", async () => {
    stubServer(view());
    render(<MonthlyPicksAdmin />);
    const dialog = await openNewEditor();
    const fresh = groupOf(dialog, "농·축·수산물");
    const processed = groupOf(dialog, "가공식품");
    const health = groupOf(dialog, "건강식품");
    for (const id of ["f1", "f2", "f3"]) fireEvent.click(within(fresh).getByRole("button", { name: `${NAMES[id]} 빼기` }));
    for (const id of ["p1", "p2", "p3"]) fireEvent.click(within(processed).getByRole("button", { name: `${NAMES[id]} 빼기` }));
    for (const id of ["h1", "h2"]) fireEvent.click(within(health).getByRole("button", { name: `${NAMES[id]} 빼기` }));
    // 모두 빼도 빈 칸은 한 줄(1~10위)
    expect(fresh.querySelectorAll(".mpa-slot.is-empty")).toHaveLength(1);
    expect(within(fresh).getByText("빈 칸 10개(1~10위) — 아래 후보나 상품 찾기에서 넣어 주세요")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "회차 만들기" }));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("추천할 상품을 한 개 이상 골라 주세요."));
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);

    // 자동 추천(3개) 다음은 사진 있는 판매중 후보로 이어 채움 — 후보가 4개뿐이라 4/10
    fireEvent.click(within(fresh).getByRole("button", { name: "자동 추천으로 채우기" }));
    expect(slotNames(fresh)).toEqual(["꿀부사 사과 5kg", "제주 감귤 10kg", "절임배추 20kg", "국내산 생굴 1kg"]);
    expect(within(fresh).getByRole("heading", { level: 3 }).textContent).toContain("4/10");

    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal("confirm", confirm);
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(confirm).toHaveBeenCalledWith("저장하지 않은 내용이 있어요. 닫을까요?");
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("고치지 않았으면 묻지 않고 닫힘 · 게시하기를 끄고 만들면 '게시 전'으로 저장", async () => {
    stubServer(view());
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    render(<MonthlyPicksAdmin />);

    let dialog = await openNewEditor();
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(confirm).not.toHaveBeenCalled();

    dialog = await openNewEditor();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /게시하기/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "회차 만들기" }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("12.28(월) ~ 1.3(일) 회차를 저장했어요(게시 전). 게시하면 링크로 볼 수 있어요."));
    expect((api.calls.find((call) => call.method === "POST")?.body as { published: boolean }).published).toBe(false);
    expect(await within(shareCard()).findByRole("button", { name: "지금 게시하기" })).toBeTruthy();
  });
});

describe("추천 상품 — TOP 10(묶음마다 10칸)", () => {
  // 후보: 농·축·수산물 14개 · 가공식품 12개 · 건강식품 11개(8~11위는 해외 건강식품) · 자동 추천은 묶음마다 점수 순 10개
  function topTenView(): PickAdminView {
    const fresh = Array.from({ length: 14 }, (_, index) => cand(`tf${index + 1}`, "fresh", {
      name: `농산 추천 ${index + 1}`,
      weekRank: index + 1,
      score: 60 - index,
      reasons: [{ kind: "week_rank", label: `최근 7일 판매 ${index + 1}위` }]
    }));
    const processed = Array.from({ length: 12 }, (_, index) => cand(`tp${index + 1}`, "processed", {
      name: `가공 추천 ${index + 1}`,
      weekRank: index + 1,
      score: 50 - index,
      reasons: [{ kind: "week_rank", label: `최근 7일 판매 ${index + 1}위` }]
    }));
    const health = Array.from({ length: 11 }, (_, index) => cand(`th${index + 1}`, "health", {
      name: `건강 추천 ${index + 1}`,
      weekRank: index + 1,
      score: 40 - index,
      reasons: [{ kind: "week_rank", label: `최근 7일 판매 ${index + 1}위` }],
      ...(index >= 7 ? { categoryId: "c-health-world", categoryName: "✈️ 해외 건강식품", delivery: "overseas" as const } : {})
    }));
    return view({
      products: Object.fromEntries([...fresh, ...processed, ...health].map((item) => [item.productId, briefOf(item)])),
      candidates: { fresh, processed, health },
      auto: {
        fresh: fresh.slice(0, 10).map((item) => item.productId),
        processed: processed.slice(0, 10).map((item) => item.productId),
        health: health.slice(0, 10).map((item) => item.productId)
      }
    });
  }
  const freshName = (n: number) => `농산 추천 ${n}`;
  const processedName = (n: number) => `가공 추천 ${n}`;
  const healthName = (n: number) => `건강 추천 ${n}`;
  const candNames = (group: HTMLElement) => Array.from(group.querySelectorAll(".mpa-cands .mpa-cand strong")).map((node) => node.textContent);
  const button = (group: HTMLElement, name: string) => within(group).getByRole("button", { name }) as HTMLButtonElement;

  it("10칸이 다 차면 넣기·자동 채우기 막힘 · 후보 12개씩 더 보기 · 빼면 빈 칸 한 줄 → 다시 넣기 · 자동 채우기는 빈 칸만 · 묶음 셋 30개 저장 · 카톡 글 TOP 10 · 목록 사진 4장씩 + 남은 수", async () => {
    stubServer(topTenView());
    render(<MonthlyPicksAdmin />);
    const dialog = await openNewEditor();
    const fresh = groupOf(dialog, "농·축·수산물");
    const processed = groupOf(dialog, "가공식품");
    const health = groupOf(dialog, "건강식품");

    // 자동 추천 10개씩으로 채워 열림 · 10/10(다 참 표시) · 빈 칸 줄 없음
    expect(slotNames(fresh)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(freshName));
    expect(slotNames(processed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(processedName));
    expect(slotNames(health)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(healthName));
    expect(button(health, `${healthName(11)} 넣기`).disabled).toBe(true);
    const freshCount = within(fresh).getByRole("heading", { level: 3 }).querySelector("span");
    expect([freshCount?.textContent, freshCount?.className]).toEqual(["10/10", "is-full"]);
    expect(fresh.querySelectorAll(".mpa-slot.is-empty")).toHaveLength(0);
    expect(Array.from(fresh.querySelectorAll(".mpa-slot-no")).map((node) => node.textContent)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
    // 다 찼으면 11번째 후보 넣기 · 자동 채우기 막힘
    expect(button(fresh, `${freshName(11)} 넣기`).disabled).toBe(true);
    expect(button(fresh, "자동 추천으로 채우기").disabled).toBe(true);
    expect(button(fresh, `${freshName(1)} 넣음`).disabled).toBe(true);

    // 후보는 12개씩 · '후보 더 보기(2개 더)' → 14개 · 후보가 12개뿐인 묶음은 더 보기 없음
    expect(candNames(fresh)).toHaveLength(12);
    fireEvent.click(button(fresh, "후보 더 보기(2개 더)"));
    expect(candNames(fresh)).toEqual(Array.from({ length: 14 }, (_, index) => freshName(index + 1)));
    expect(within(fresh).queryByRole("button", { name: /후보 더 보기/ })).toBeNull();
    expect(candNames(processed)).toHaveLength(12);
    expect(within(processed).queryByRole("button", { name: /후보 더 보기/ })).toBeNull();
    expect(candNames(health)).toHaveLength(11);

    // 한 칸 빼면 9/10 · 빈 칸 한 줄(10위) · 넣기 열림 → 11번째를 넣으면 다시 10/10
    fireEvent.click(button(fresh, `${freshName(3)} 빼기`));
    expect(within(fresh).getByRole("heading", { level: 3 }).textContent).toContain("9/10");
    expect(within(fresh).getByText("빈 칸 1개(10위) — 아래 후보나 상품 찾기에서 넣어 주세요")).toBeTruthy();
    expect(fresh.querySelector(".mpa-slot.is-empty .mpa-slot-no")?.textContent).toBe("10");
    expect(button(fresh, "자동 추천으로 채우기").disabled).toBe(false);
    fireEvent.click(button(fresh, `${freshName(11)} 넣기`));
    expect(slotNames(fresh)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10, 11].map(freshName));
    expect(fresh.querySelectorAll(".mpa-slot.is-empty")).toHaveLength(0);
    expect(button(fresh, `${freshName(3)} 넣기`).disabled).toBe(true);

    // 가공식품 두 칸 빼면 '빈 칸 2개(9~10위)' → 자동 추천으로 채우기 = 빈 칸만 자동 추천 순서로(맨 뒤에)
    fireEvent.click(button(processed, `${processedName(1)} 빼기`));
    fireEvent.click(button(processed, `${processedName(2)} 빼기`));
    expect(within(processed).getByRole("heading", { level: 3 }).textContent).toContain("8/10");
    expect(within(processed).getByText("빈 칸 2개(9~10위) — 아래 후보나 상품 찾기에서 넣어 주세요")).toBeTruthy();
    fireEvent.click(button(processed, "자동 추천으로 채우기"));
    expect(slotNames(processed)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 1, 2].map(processedName));
    expect(button(processed, "자동 추천으로 채우기").disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole("button", { name: "회차 만들기" }));
    await waitFor(() => expect(api.calls.some((call) => call.method === "POST")).toBe(true));
    const post = api.calls.find((call) => call.method === "POST") as Call;
    const items = (post.body as { items: Array<{ productId: string; group: PickGroupKey }> }).items;
    expect(items).toHaveLength(30);
    expect(items.filter((item) => item.group === "fresh").map((item) => item.productId)).toEqual(["tf1", "tf2", "tf4", "tf5", "tf6", "tf7", "tf8", "tf9", "tf10", "tf11"]);
    expect(items.filter((item) => item.group === "processed").map((item) => item.productId)).toEqual(["tp3", "tp4", "tp5", "tp6", "tp7", "tp8", "tp9", "tp10", "tp1", "tp2"]);
    expect(items.filter((item) => item.group === "health").map((item) => item.productId)).toEqual(["th1", "th2", "th3", "th4", "th5", "th6", "th7", "th8", "th9", "th10"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 카톡 글: 묶음 머리 'TOP 10' · 1~3번만 + 그 밑 줄 '… 4~10위는 아래 링크에서 더보기'(2026-12-28) · 안내 칩
    expect(await within(shareCard()).findByText("12.28(월) ~ 1.3(일) 회차")).toBeTruthy();
    const lines = (within(shareCard()).getByLabelText("카톡에 붙여 넣을 글").textContent ?? "").split("\n");
    const freshAt = lines.indexOf("■ 농·축·수산물 TOP 10");
    const processedAt = lines.indexOf("■ 가공식품 TOP 10");
    const healthAt = lines.indexOf("■ 건강식품 TOP 10");
    expect([freshAt > 0, processedAt > freshAt, healthAt > processedAt]).toEqual([true, true, true]);
    const more = "… 4~10위는 아래 링크에서 더보기";
    expect(lines.slice(freshAt + 1, freshAt + 5)).toEqual([...[1, 2, 4].map((n, index) => `${index + 1}. ${freshName(n)}`), more]);
    expect(lines.slice(processedAt + 1, processedAt + 5)).toEqual([...[3, 4, 5].map((n, index) => `${index + 1}. ${processedName(n)}`), more]);
    expect(lines.slice(healthAt + 1, healthAt + 5)).toEqual([...[1, 2, 3].map((n, index) => `${index + 1}. ${healthName(n)}`), more]);
    expect(lines.some((line) => line.startsWith("4. "))).toBe(false);
    expect(within(shareCard()).getByText("카톡 글에는 묶음마다 3개까지 · 나머지는 링크에서")).toBeTruthy();

    // 회차 목록: 10/10 · 사진은 묶음마다 4장(12장) + 남은 수 +18
    const row = rowOf("12.28(월) ~ 1.3(일)");
    expect(within(row).getByText("농·축·수산물 10/10")).toBeTruthy();
    expect(within(row).getByText("가공식품 10/10")).toBeTruthy();
    expect(within(row).getByText("건강식품 10/10")).toBeTruthy();
    expect(row.querySelectorAll(".mpa-row-thumbs img")).toHaveLength(12);
    expect(row.querySelector(".mpa-row-thumbs .is-more")?.textContent).toBe("+18");
  });
});
