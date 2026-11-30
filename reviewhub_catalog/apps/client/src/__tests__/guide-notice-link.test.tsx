// 메인 홈 공지에서 넘어온 주소(/guide?notice=공지 id)로 공지사항 화면을 열면 그 공지 팝업이 바로 열리고, 주소의 notice는 지워집니다.
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { GuidePage } from "@/pages/catalog/PublicCatalog";

const notices = [
  { id: "pinned", title: "발주 마감시간 안내", content: "오전 9시 30분까지 들어온 주문을 당일 발주합니다.", isPinned: true, isActive: true, createdAt: "2026-10-01 00:00:00", updatedAt: "2026-10-01 00:00:00" },
  { id: "card", title: "[긴급공지] 카드결제 중단 안내", content: "빠른 정상화를 위해 최선을 다하겠습니다!", isPinned: false, isActive: true, createdAt: "2026-11-10 01:00:00", updatedAt: "2026-11-10 01:00:00" },
  { id: "pay", title: "[결제 안내] 신용카드 결제 가능", content: "도매몰에서 신용카드 이용이 가능해졌습니다.", isPinned: false, isActive: true, createdAt: "2026-10-22 01:00:00", updatedAt: "2026-10-22 01:00:00" }
];

function json(data: unknown) {
  return new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "Content-Type": "application/json" } });
}

let lastSearch = "";
function LocationProbe() {
  lastSearch = useLocation().search;
  return null;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("공지사항 화면 ?notice= 바로 열기", () => {
  it("주소의 공지를 팝업으로 열고 notice는 주소에서 지웁니다", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/catalog/notices")) return json({ notices });
      if (url.includes("/catalog/guide")) return json({ settings: {} });
      return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
    }));
    render(
      <MemoryRouter initialEntries={["/guide?notice=card"]}>
        <Routes><Route path="/guide" element={<><GuidePage /><LocationProbe /></>} /></Routes>
      </MemoryRouter>
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("[긴급공지] 카드결제 중단 안내");
    await waitFor(() => expect(lastSearch).toBe(""));
  });
});

describe("공지사항 운영 공지 목록(게시판형, 2026-11-30)", () => {
  it("필독 공지는 맨 위 고정 · 구분(필독/최신/공지) · 제목 + 한 줄 미리보기 · 등록일, 누르면 팝업에서 전체 내용", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/catalog/notices")) return json({ notices });
      if (url.includes("/catalog/guide")) return json({ settings: {} });
      return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
    }));
    render(
      <MemoryRouter initialEntries={["/guide"]}>
        <Routes><Route path="/guide" element={<GuidePage />} /></Routes>
      </MemoryRouter>
    );
    const board = (await screen.findByRole("heading", { level: 2, name: "운영 공지" })).closest("section") as HTMLElement;
    const rows = Array.from(board.querySelectorAll<HTMLButtonElement>(".nb-row"));
    expect(rows.map((row) => row.querySelector(".nb-title strong")?.textContent)).toEqual(["발주 마감시간 안내", "[긴급공지] 카드결제 중단 안내", "[결제 안내] 신용카드 결제 가능"]);
    expect(rows.map((row) => row.querySelector(".nb-tag")?.textContent?.trim())).toEqual(["필독", "최신", "공지"]);
    expect(rows[1].querySelector(".nb-title small")?.textContent).toBe("빠른 정상화를 위해 최선을 다하겠습니다!");
    expect(rows[1].querySelector("time")?.textContent).toMatch(/2026\.11\.10/);
    // 위 바로가기: 운영 공지 수 · 섹션 이동
    const jump = screen.getByRole("navigation", { name: "공지사항 바로가기" });
    expect(within(jump).getByRole("link", { name: /운영 공지/ }).getAttribute("href")).toBe("#nb-notices");
    expect(within(jump).getByRole("link", { name: /운영 공지/ }).textContent).toContain("3");
    expect(within(jump).getByRole("link", { name: /자주 묻는 질문/ }).getAttribute("href")).toBe("#nb-faq");
    for (const id of ["nb-notices", "nb-must", "nb-order", "nb-cs", "nb-etc", "nb-faq"]) expect(document.getElementById(id)).toBeTruthy();
    fireEvent.click(rows[1]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/빠른 정상화를 위해 최선을 다하겠습니다/)).toBeTruthy();
  });
});

describe("메인 홈 공지사항", () => {
  it("공지 줄·필독 공지를 누르면 공지사항으로 넘어가지 않고 홈에서 바로 팝업을 엽니다", async () => {
    vi.resetModules();
    const catalog = { categories: [], products: [], priceHistory: [], recentSoldOutIssues: [], shippingPolicies: [], notices, settings: {} };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/catalog(\/initial)?(\?|$)/.test(url)) return json(catalog);
      return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } });
    }));
    const { CatalogHome } = await import("@/pages/catalog/PublicCatalog");
    let lastPath = "";
    function PathProbe() {
      lastPath = useLocation().pathname + useLocation().search;
      return null;
    }
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes><Route path="*" element={<><CatalogHome /><PathProbe /></>} /></Routes>
      </MemoryRouter>
    );
    const board = (await screen.findByRole("heading", { level: 2, name: "공지사항" })).closest("section") as HTMLElement;
    fireEvent.click(within(board).getByText("[긴급공지] 카드결제 중단 안내").closest("button") as HTMLButtonElement);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/빠른 정상화를 위해 최선을 다하겠습니다/)).toBeTruthy();
    expect(lastPath).toBe("/");
    fireEvent.click(within(dialog).getByRole("button", { name: "확인했습니다" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // 필독 공지도 같은 자리에서 열립니다
    fireEvent.click(within(board).getByText("발주 마감시간 안내").closest("button") as HTMLButtonElement);
    expect((await screen.findByRole("dialog")).textContent).toContain("오전 9시 30분까지");
    expect(lastPath).toBe("/");
    // "공지사항 바로보기"는 그대로 공지사항 화면으로 갑니다
    expect(within(board).getByRole("link", { name: "공지사항 바로보기" }).getAttribute("href")).toBe("/guide");
  });
});
