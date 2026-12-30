// 관리자 > 공지·팝업 > 품절·가격 카톡 > ③ 상품 안내 이미지(2026-12-28 관리자 요청 — 다른 회사처럼 그날 품절·재입고·신규·가격 인상·인하를
// 이미지 여러 장으로, 매주 월요일 인기 TOP 10도(2026-12-30 전에는 격주) · MD가 ZIP으로 받아 압축을 풀고 카톡으로 바로 · 마스터 관리자가 설정 관리):
// 불러오기 · 칩 · 미리보기(번호·이름표) · 크게 보기(앞·다음 장) · 한 장 저장 · ZIP 받기(번호 순서 파일 이름 · ZIP 이름) ·
// 설정(뺄 상품·카테고리 · 신규 칸 · 맨 아래 안내 글 — 저장 전에도 미리보기에 바로 · 되돌리기 · 저장 PUT · 409면 새 설정) ·
// 주간 TOP 10(월요일만 켜짐 · 이번만 켜고 끄기) · 휴대폰에서만 '카톡으로 공유' · 불러오기 실패 · 바뀐 상품 없는 날 · 그리기 오류.
// 캔버스 그리기(kakao-cardnews-render.ts)는 happy-dom에 캔버스가 없어 가짜로 바꾸고(따로 kakao-cardnews-render.test.ts), ZIP 만들기도
// 가짜로 바꿔 넘긴 파일만 봅니다(ZIP 모양은 zip-store.test.ts).
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardnewsPick, CardnewsSavedSettings, KakaoCardnewsView } from "@repo/shared/kakao-cardnews";
import type { CardnewsRenderJob, CardnewsRenderOptions, CardnewsRenderedPage } from "@/pages/admin/kakao-cardnews-render";
import type { ZipEntry } from "@/lib/zip-store";

const toastMock = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock, Toaster: () => null }));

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
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    api.calls.push({ path, method, body });
    return api.handler?.(path, method, body) ?? json({ message: "없는 주소" }, 404);
  })
}));

// 그리기: 쪽마다 가짜 PNG(파일 이름이 든 Blob) + 가짜 주소 · 한 장씩 알려 줌 — fail을 넣으면 한 번 실패
const renderer = vi.hoisted(() => ({ calls: [] as CardnewsRenderJob[], fail: null as Error | null }));
vi.mock("@/pages/admin/kakao-cardnews-render", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/pages/admin/kakao-cardnews-render")>();
  return {
    ...actual,
    renderCardnewsPages: vi.fn(async (job: CardnewsRenderJob, options: CardnewsRenderOptions = {}) => {
      renderer.calls.push(job);
      if (renderer.fail) {
        const error = renderer.fail;
        renderer.fail = null;
        throw error;
      }
      const pages: CardnewsRenderedPage[] = job.plan.pages.map((page) => ({ page, blob: new Blob([page.fileName], { type: "image/png" }), url: `blob:test/${page.fileName}` }));
      pages.forEach((item, index) => options.onPage?.(item, index + 1, pages.length));
      return pages;
    }),
    revokeCardnewsPages: vi.fn()
  };
});

const zip = vi.hoisted(() => ({ entries: [] as ZipEntry[] }));
vi.mock("@/lib/zip-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/zip-store")>();
  return {
    ...actual,
    buildStoredZip: vi.fn(async (entries: ZipEntry[]) => {
      zip.entries = entries;
      return new Blob(["zip"], { type: "application/zip" });
    })
  };
});

import { KakaoCardnews } from "@/pages/admin/KakaoCardnews";

const SETTINGS: CardnewsSavedSettings = { picksMode: "round", includeNew: true, excludeCategoryIds: [], excludeProductIds: [], footerNote: "", updatedAt: null, updatedBy: null };
const ALL_FILES = ["01_cover.png", "02_stock.png", "03_price-up.png", "04_price-down.png", "05_top10-fresh.png", "06_top10-processed.png"];

function item(productId: string, categoryId: string, name: string, price: number | null) {
  return { key: `${productId}|`, productId, categoryId, name, imageUrl: null, price };
}

function priceRow(productId: string, categoryId: string, name: string, direction: "up" | "down", oldPrice: number, newPrice: number) {
  return { key: `${productId}|`, productId, categoryId, name, imageUrl: null, direction, aPrice: { oldPrice, newPrice }, generalPrice: null };
}

function pick(rank: number, productId: string, categoryId: string, name: string): CardnewsPick {
  return { rank, productId, categoryId, name, imageUrl: null, price: 20000, optionCount: 1, delivery: "domestic", status: "on_sale", reasons: [`최근 7일 판매 ${rank}위`] };
}

/** 2026-12-28(월, 주간 TOP 10 넣는 월요일): 품절 2 · 재입고 1 · 신규 1 · 인상 1 · 인하 1 · TOP 10 농·축·수산물 2 + 가공식품 1 → 6장 */
function view(overrides: Partial<KakaoCardnewsView> = {}): KakaoCardnewsView {
  return {
    today: "2026-12-28",
    day: "2026-12-28",
    days: ["2026-12-28", "2026-12-27", "2026-12-26", "2026-12-25"],
    soldOut: [item("p1", "c1", "제주 감귤 10kg", null), item("p2", "c2", "간장게장 1kg", null)],
    restocked: [item("p3", "c1", "부사 사과 5kg", 32000)],
    newProducts: [item("p4", "c3", "6년근 홍삼정 240g", 55000)],
    up: [priceRow("p5", "c1", "절임배추 20kg", "up", 30000, 32000)],
    down: [priceRow("p6", "c2", "명란젓 500g", "down", 18000, 16500)],
    picks: {
      mode: "auto",
      roundId: null,
      period: "12.22(화) ~ 12.28(월)",
      anchor: "20261228",
      groups: [
        { key: "fresh", label: "농·축·수산물", items: [pick(1, "p1", "c1", "제주 감귤 10kg"), pick(2, "p7", "c1", "성주 참외 2kg")] },
        { key: "processed", label: "가공식품", items: [pick(1, "p2", "c2", "간장게장 1kg")] }
      ]
    },
    categories: [{ id: "c1", name: "🥕 농산" }, { id: "c2", name: "🥫 가공식품" }, { id: "c3", name: "💊 국내 건강식품" }],
    settings: SETTINGS,
    excludedProducts: [],
    membersOnly: false,
    generatedAt: "2026-12-28T05:00:00.000Z",
    ...overrides
  };
}

const isViewRequest = (path: string, method: string) => method === "GET" && path.startsWith("/catalog/admin/kakao-cardnews?day=");
const dayOf = (path: string) => decodeURIComponent(path.slice(path.indexOf("=") + 1));

function stubServer(make: (day: string) => KakaoCardnewsView) {
  api.handler = (path, method) => (isViewRequest(path, method) ? json(make(dayOf(path))) : undefined);
}

const imageCard = () => screen.getByRole("region", { name: "③ 상품 안내 이미지" });
const chips = () => imageCard().querySelector(".kcn-counts") as HTMLElement;
const zipButton = () => screen.getByRole("button", { name: /이미지 모두 받기|ZIP 만드는 중/ }) as HTMLButtonElement;
const grid = () => screen.getByRole("list", { name: "이미지 미리보기" });
const lastJob = () => renderer.calls[renderer.calls.length - 1];
const fileNames = (job: CardnewsRenderJob | undefined) => (job ? job.plan.pages.map((page) => page.fileName) : []);

/** 다 그려 ZIP 받기가 켜질 때까지(설정을 고친 뒤 0.45초 기다렸다 그림) */
async function waitReady(count: number) {
  await waitFor(() => {
    expect(zipButton().disabled).toBe(false);
    expect(zipButton().textContent).toContain(`ZIP · ${count}장`);
  }, { timeout: 4000 });
}

function mockPointer(coarse: boolean) {
  window.matchMedia = vi.fn((query: string) => ({
    matches: coarse && query === "(pointer: coarse)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false
  })) as unknown as typeof window.matchMedia;
}

function setNavigator(key: "share" | "canShare", value: unknown) {
  Object.defineProperty(window.navigator, key, { configurable: true, value });
}

const originalMatchMedia = window.matchMedia;
const originalCreateUrl = URL.createObjectURL;
const originalRevokeUrl = URL.revokeObjectURL;
let downloads: Array<{ name: string; href: string }> = [];

beforeEach(() => {
  api.calls = [];
  api.handler = null;
  renderer.calls = [];
  renderer.fail = null;
  zip.entries = [];
  downloads = [];
  toastMock.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  toastMock.info.mockClear();
  mockPointer(false);
  URL.createObjectURL = vi.fn(() => "blob:test/zip") as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.getAttribute("href") ?? "" });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.matchMedia = originalMatchMedia;
  URL.createObjectURL = originalCreateUrl;
  URL.revokeObjectURL = originalRevokeUrl;
  delete (window.navigator as unknown as Record<string, unknown>).share;
  delete (window.navigator as unknown as Record<string, unknown>).canShare;
});

describe("③ 상품 안내 이미지 — 미리보기 · 받기", () => {
  it("불러오기 → 칩 · 미리보기 6장(번호·이름표) · 크게 보기(앞·다음 장) · 한 장 저장", async () => {
    stubServer(() => view());
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);

    expect(api.calls[0]).toMatchObject({ path: "/catalog/admin/kakao-cardnews?day=2026-12-28", method: "GET" });
    for (const text of ["이미지 6장", "품절 2", "재입고 1", "신규 1", "인상 1", "인하 1", "TOP 10 3"]) expect(within(chips()).getByText(text)).toBeTruthy();
    expect(within(chips()).queryByText("저장 안 한 설정으로 보는 중")).toBeNull();
    expect(within(imageCard()).getByText("12월 28일(월) 상품 안내 이미지")).toBeTruthy();
    // 그리기에 넘긴 것: 오늘 · 표지 → 품절·재입고·신규 → 인상 → 인하 → TOP 10 묶음마다(파일 이름이 번호로 시작)
    expect(lastJob().today).toBe("2026-12-28");
    expect(fileNames(lastJob())).toEqual(ALL_FILES);

    const tiles = within(grid()).getAllByRole("listitem");
    expect(tiles.map((tile) => tile.querySelector(".kcn-tile-label")?.textContent)).toEqual([
      "1 / 6표지",
      "2 / 6품절 · 재입고·판매 재개 · 신규 상품",
      "3 / 6가격 인상 1~1 / 1",
      "4 / 6가격 인하 1~1 / 1",
      "5 / 6TOP 10 · 농·축·수산물",
      "6 / 6TOP 10 · 가공식품"
    ]);
    expect(tiles[0].querySelector("img")?.getAttribute("src")).toBe("blob:test/01_cover.png");

    // 크게 보기 → 다음 장 → 이 이미지 저장
    fireEvent.click(within(grid()).getByRole("button", { name: "2번 이미지 크게 보기 · 품절 · 재입고·판매 재개 · 신규 상품" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 / 6 · 품절 · 재입고·판매 재개 · 신규 상품")).toBeTruthy();
    expect(within(dialog).getByRole("img").getAttribute("src")).toBe("blob:test/02_stock.png");
    fireEvent.click(within(dialog).getByRole("button", { name: /다음 장/ }));
    expect(within(dialog).getByText("3 / 6 · 가격 인상 1~1 / 1")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: /앞 장/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /다음 장/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: /이 이미지 저장/ }));
    expect(downloads).toEqual([{ name: "두고푸드_상품안내_12월28일_03_price-up.png", href: "blob:test/03_price-up.png" }]);
    fireEvent.click(within(dialog).getByRole("button", { name: "닫기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 미리보기 칸의 저장 단추
    fireEvent.click(within(grid()).getByRole("button", { name: "1번 이미지 저장" }));
    expect(downloads[1]).toEqual({ name: "두고푸드_상품안내_12월28일_01_cover.png", href: "blob:test/01_cover.png" });
  });

  it("ZIP 받기: 번호 순서대로 파일 이름 · ZIP 이름 '두고푸드_상품안내_12월28일.zip' · 알림", async () => {
    stubServer(() => view());
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);

    fireEvent.click(zipButton());
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("이미지 6장을 ZIP으로 받았어요. 압축을 풀어 번호 순서대로 단톡방에 보내 주세요."));
    expect(zip.entries.map((entry) => entry.name)).toEqual(ALL_FILES);
    expect(zip.entries.every((entry) => entry.data instanceof Blob)).toBe(true);
    expect(downloads).toEqual([{ name: "두고푸드_상품안내_12월28일.zip", href: "blob:test/zip" }]);
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("휴대폰(손가락 화면)에서만 '카톡으로 공유' — 사진만 번호 순서대로 · 공유 창을 닫으면 알림 없음 · PC는 ZIP 안내만", async () => {
    stubServer(() => view());
    const pc = render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);
    expect(screen.queryByRole("button", { name: /카톡으로 공유/ })).toBeNull();
    expect(screen.getByText(/ZIP을 받아 압축을 풀고, 사진을 번호 순서대로 단톡방에 올려 주세요/)).toBeTruthy();
    pc.unmount();

    mockPointer(true);
    const share = vi.fn(async (data: ShareData) => {
      void data;
    });
    setNavigator("share", share);
    setNavigator("canShare", vi.fn(() => true));
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);
    expect(screen.getByText(/'카톡으로 공유'를 누르고 카카오톡 → 단톡방을 고르면 사진이 번호 순서대로 한 번에 가요/)).toBeTruthy();
    const button = screen.getByRole("button", { name: /카톡으로 공유\(휴대폰\)/ });
    fireEvent.click(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const shared = share.mock.calls[0][0];
    expect((shared.files ?? []).map((file) => file.name)).toEqual(ALL_FILES);
    expect(shared.text).toBeUndefined();

    share.mockRejectedValueOnce(Object.assign(new Error("닫음"), { name: "AbortError" }));
    fireEvent.click(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    expect(toastMock.error).not.toHaveBeenCalled();
  });
});

describe("③ 상품 안내 이미지 — 설정", () => {
  it("상품 빼기 → 저장 전에도 미리보기에 바로 · 되돌리기 · 다시 빼고 저장(PUT · 기준 시각) → 알림·마지막 저장", async () => {
    let saved: CardnewsSavedSettings = SETTINGS;
    api.handler = (path, method, body) => {
      if (isViewRequest(path, method)) return json(view({ settings: saved }));
      if (path === "/catalog/admin/kakao-cardnews/settings" && method === "PUT") {
        saved = { ...(body as { settings: CardnewsSavedSettings }).settings, updatedAt: "2026-12-28T05:00:00.000Z", updatedBy: "MD 계정" };
        return json({ settings: saved });
      }
      return undefined;
    };
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);

    fireEvent.click(screen.getByRole("button", { name: /이미지 설정/ }));
    expect(screen.getByText("아직 저장한 적 없어요(기본 설정)")).toBeTruthy();
    const select = screen.getByRole("combobox", { name: "뺄 상품 고르기" });
    expect(within(select).getByRole("option", { name: "이날 목록·TOP 10에서 고르기 (7개)" })).toBeTruthy();
    fireEvent.change(select, { target: { value: "p1" } });

    // 품절·TOP 10에서 감귤이 바로 빠짐(저장 안 한 설정)
    expect(within(chips()).getByText("품절 1")).toBeTruthy();
    expect(within(chips()).getByText("TOP 10 2")).toBeTruthy();
    expect(within(chips()).getByText("저장 안 한 설정으로 보는 중")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "뺀 상품" })).getByText("제주 감귤 10kg")).toBeTruthy();
    await waitFor(() => expect(lastJob().content.soldOut.map((row) => row.productId)).toEqual(["p2"]), { timeout: 4000 });
    expect(lastJob().content.picks?.groups[0].items.map((row) => [row.rank, row.productId])).toEqual([[1, "p7"]]);
    expect(api.calls.some((call) => call.method === "PUT")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /되돌리기/ }));
    expect(within(chips()).getByText("품절 2")).toBeTruthy();
    expect(within(chips()).queryByText("저장 안 한 설정으로 보는 중")).toBeNull();
    expect(screen.queryByRole("list", { name: "뺀 상품" })).toBeNull();

    fireEvent.change(screen.getByRole("combobox", { name: "뺄 상품 고르기" }), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("button", { name: /설정 저장/ }));
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledWith("상품 안내 이미지 설정을 저장했어요. 모든 관리자에게 같이 적용돼요."));
    expect(api.calls.find((call) => call.method === "PUT")).toEqual({
      path: "/catalog/admin/kakao-cardnews/settings",
      method: "PUT",
      body: { settings: { picksMode: "round", includeNew: true, excludeCategoryIds: [], excludeProductIds: ["p1"], footerNote: "" }, baseUpdatedAt: null }
    });
    expect(within(chips()).queryByText("저장 안 한 설정으로 보는 중")).toBeNull();
    expect(screen.getByText(/^마지막 저장 .+ · MD 계정$/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /설정 저장/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(chips()).getByText("품절 1")).toBeTruthy();
  });

  it("카테고리 빼기 · 신규 칸 끄기 · 맨 아래 안내 글 → 쪽 수·그리는 내용이 바로 바뀜", async () => {
    stubServer(() => view());
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);
    fireEvent.click(screen.getByRole("button", { name: /이미지 설정/ }));

    // 가공식품 카테고리를 빼면 간장게장(품절·TOP 10)·명란젓(인하)이 빠져 인하 쪽·가공식품 TOP 10 쪽이 없어짐
    fireEvent.click(screen.getByRole("checkbox", { name: "🥫 가공식품" }));
    expect(within(chips()).getByText("품절 1")).toBeTruthy();
    expect(within(chips()).getByText("인하 0")).toBeTruthy();
    expect(within(chips()).getByText("TOP 10 2")).toBeTruthy();
    await waitReady(4);
    expect(fileNames(lastJob())).toEqual(["01_cover.png", "02_stock.png", "03_price-up.png", "04_top10-fresh.png"]);

    fireEvent.click(screen.getByRole("switch", { name: "그날 새로 등록한 상품 칸 넣기" }));
    expect(within(chips()).queryByText(/^신규/)).toBeNull();
    const footer = screen.getByPlaceholderText("예) ※ 리뷰 택배 서비스 제외");
    fireEvent.change(footer, { target: { value: "※ 리뷰 택배 서비스 제외" } });
    expect(screen.getByText("14 / 60")).toBeTruthy();
    await waitFor(() => {
      expect(lastJob().content.newProducts).toEqual([]);
      expect(lastJob().content.footerNote).toBe("※ 리뷰 택배 서비스 제외");
    }, { timeout: 4000 });
    expect(screen.getByText("TOP 10 매주 월요일 · 신규 상품 뺌 · 뺀 카테고리 1 · 맨 아래 안내 글")).toBeTruthy();
  });

  it("저장이 409(다른 관리자가 먼저 바꿈)면 알림 하나 + 새 설정을 불러와 그 설정으로 보여 줌", async () => {
    let other = false;
    api.handler = (path, method) => {
      if (isViewRequest(path, method)) {
        return json(other
          ? view({ settings: { ...SETTINGS, excludeProductIds: ["p2"], updatedAt: "2026-12-28T04:00:00.000Z", updatedBy: "다른 관리자" }, excludedProducts: [{ id: "p2", name: "간장게장 1kg" }] })
          : view());
      }
      if (path === "/catalog/admin/kakao-cardnews/settings" && method === "PUT") {
        other = true;
        return json({ message: "다른 관리자가 먼저 설정을 바꿨어요. 화면을 새로 고친 뒤 다시 저장해 주세요." }, 409);
      }
      return undefined;
    };
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);
    fireEvent.click(screen.getByRole("button", { name: /이미지 설정/ }));
    fireEvent.change(screen.getByRole("combobox", { name: "뺄 상품 고르기" }), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("button", { name: /설정 저장/ }));

    await waitFor(() => expect(toastMock.error).toHaveBeenCalledWith("다른 관리자가 먼저 설정을 바꿨어요. 새 설정을 불러왔으니 다시 고쳐 저장해 주세요."));
    await waitFor(() => expect(screen.getByText(/· 다른 관리자$/)).toBeTruthy());
    const excluded = screen.getByRole("list", { name: "뺀 상품" });
    expect(within(excluded).getByText("간장게장 1kg")).toBeTruthy();
    expect(within(excluded).queryByText("제주 감귤 10kg")).toBeNull();
    expect(within(chips()).getByText("품절 1")).toBeTruthy();
    expect(within(chips()).queryByText("저장 안 한 설정으로 보는 중")).toBeNull();
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    expect(toastMock.info).not.toHaveBeenCalled();
    expect(api.calls.filter((call) => call.method === "GET")).toHaveLength(2);
  });

  it("주간 TOP 10: 월요일엔 켜짐 · 이번만 끄면 TOP 10 쪽이 빠짐(설정은 그대로) · 다른 날은 꺼짐 + 다음 TOP 10 날 · 이번만 켜기", async () => {
    stubServer((day) => view({ day }));
    const { rerender } = render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    await waitReady(6);
    const toggle = () => screen.getByRole("switch", { name: "이번 이미지에 주간 인기 TOP 10 넣기" }) as HTMLInputElement;
    expect(toggle().checked).toBe(true);
    expect(screen.getByText("이날은 주간 TOP 10을 보내는 날이에요 · 최근 7일 판매 기준")).toBeTruthy();

    fireEvent.click(toggle());
    await waitReady(4);
    expect(fileNames(lastJob())).toEqual(ALL_FILES.slice(0, 4));
    expect(within(chips()).queryByText(/^TOP 10/)).toBeNull();
    expect(within(chips()).queryByText("저장 안 한 설정으로 보는 중")).toBeNull();

    // 일요일(12.27)은 TOP 10 날이 아님 → 꺼짐 · 다음 TOP 10 날 안내 · 이번만 켤 수 있음
    rerender(<KakaoCardnews day="2026-12-27" today="2026-12-28" reloadKey={0} />);
    await waitFor(() => expect(screen.getByText("12월 27일(일) 상품 안내 이미지")).toBeTruthy());
    await waitReady(4);
    expect(toggle().checked).toBe(false);
    expect(screen.getByText("다음 TOP 10 날은 12월 28일(월)이에요 · 이번만 켤 수 있어요")).toBeTruthy();
    fireEvent.click(toggle());
    await waitReady(6);
    expect(fileNames(lastJob()).slice(-2)).toEqual(["05_top10-fresh.png", "06_top10-processed.png"]);
    expect(api.calls.some((call) => call.method === "PUT")).toBe(false);
  });
});

describe("③ 상품 안내 이미지 — 불러오기 실패 · 빈 날 · 그리기 오류", () => {
  it("처음 불러오기 실패 → 다시 불러오기 · 새로 고침(reloadKey) 실패면 보던 이미지 그대로 + 안내(다시 그리지 않음)", async () => {
    let fail = true;
    api.handler = (path, method) => {
      if (!isViewRequest(path, method)) return undefined;
      return fail ? json({ message: "관리자 로그인이 필요해요." }, 401) : json(view());
    };
    const { rerender } = render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);
    expect(await screen.findByText("상품 안내 이미지 자료를 불러오지 못했어요")).toBeTruthy();
    expect(screen.getByText("관리자 로그인이 필요해요.")).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    await waitReady(6);
    const drawn = renderer.calls.length;

    fail = true;
    rerender(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={1} />);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("관리자 로그인이 필요해요. 화면에는 앞서 불러온 자료가 보여요.");
    expect(within(grid()).getAllByRole("listitem")).toHaveLength(6);
    await waitReady(6);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(renderer.calls.length).toBe(drawn);

    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: /다시 불러오기/ }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.calls).toHaveLength(4);
  });

  it("바뀐 상품이 없는 날: 표지 한 장 + 안내 · 회원 잠금 안내 · TOP 10을 못 불러오면 스위치 막힘 · 그리기 오류 → '다시 그리기'", async () => {
    renderer.fail = new Error("이 브라우저에서는 이미지를 그릴 수 없어요. 크롬·사파리·삼성 인터넷 최신 버전에서 열어 주세요.");
    stubServer(() => view({ soldOut: [], restocked: [], newProducts: [], up: [], down: [], picks: null, membersOnly: true }));
    render(<KakaoCardnews day="2026-12-28" today="2026-12-28" reloadKey={0} />);

    const alert = await screen.findByRole("alert", {}, { timeout: 4000 });
    expect(alert.textContent).toContain("이 브라우저에서는 이미지를 그릴 수 없어요.");
    expect(zipButton().disabled).toBe(true);
    expect(within(chips()).getByText("바뀐 상품 없음")).toBeTruthy();
    expect(screen.getByRole("note").textContent).toContain("이 날 바뀐 상품이 없어 표지 한 장만 만들어져요.");
    expect(screen.getByText(/이미지에는 가격이 그대로 들어가니 회원 단톡방에만 보내 주세요/)).toBeTruthy();
    const toggle = screen.getByRole("switch", { name: "이번 이미지에 주간 인기 TOP 10 넣기" }) as HTMLInputElement;
    expect(toggle.disabled).toBe(true);
    expect(screen.getByText("주간 TOP 10 상품을 불러오지 못했어요.")).toBeTruthy();

    fireEvent.click(within(alert).getByRole("button", { name: /다시 그리기/ }));
    await waitReady(1);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fileNames(lastJob())).toEqual(["01_cover.png"]);
  });
});
