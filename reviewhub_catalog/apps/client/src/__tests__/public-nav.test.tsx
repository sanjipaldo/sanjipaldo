// 공개 화면 위 메뉴 정리(2026-12-19): 위탁셀러 메뉴(단가표 · 신규상품 · 가격·품절 · 키워드 분석 · 판매 도구 ▾ · 공지사항) +
// 오른쪽 공급사 ▾(공급사 센터 로그인 · 입점 신청 · 공급사 사용방법 · 공식홈페이지) + 휴대폰 더보기(판매 도구 · 안내 · 공급사).
// 서버는 가짜 fetch로 흉내 냅니다.
import React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import {
  PUBLIC_MAIN_LINKS,
  PUBLIC_MORE_SECTIONS,
  PUBLIC_SELLER_TOOLS,
  PUBLIC_SUPPLIER_MENU,
  publicMenuGroupOf,
  publicMenuItemActive
} from "@/lib/public-menu";

const ok = (data: unknown) => new Response(JSON.stringify({ ok: true, data }), { status: 200, headers: { "Content-Type": "application/json" } });
const guest = { kakaoReady: true, gate: { prices: false, keyword: true }, member: null, staff: null, channelUrl: null, canSeePrices: true, canUseKeyword: false };

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/seller-auth/me")) return ok(guest);
    return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { "Content-Type": "application/json" } });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

async function renderHeader(path = "/") {
  const { PublicHeader } = await import("@/components/public-nav/PublicNav");
  render(
    <MemoryRouter initialEntries={[path]}>
      <PublicHeader logo={<span>두고푸드</span>} />
      <Routes>
        <Route path="*" element={<Where />} />
      </Routes>
      <button type="button">바깥</button>
    </MemoryRouter>
  );
  return screen.getByRole("navigation", { name: "주요 메뉴" });
}

const visibleLinks = (root: HTMLElement) => within(root).getAllByRole("link").map((link) => link.textContent?.trim());

describe("위 메뉴 구성(lib/public-menu)", () => {
  it("위탁셀러가 매일 보는 네 칸 · 판매 도구 다섯 개(맨 앞 이번 달 추천 상품) · 공급사 세 개 + 공식홈페이지", () => {
    expect(PUBLIC_MAIN_LINKS.map((item) => item.label)).toEqual(["단가표", "신규상품", "가격·품절", "키워드 분석"]);
    expect(PUBLIC_SELLER_TOOLS.items.map((item) => [item.label, item.to])).toEqual([
      ["이번 달 추천 상품", "/pick"],
      ["백과사전", "/encyclopedia"],
      ["마진계산기", "/margin"],
      ["소싱 요청", "/sourcing"],
      ["위탁셀러 사용방법", "/how-to/seller"]
    ]);
    expect(PUBLIC_SUPPLIER_MENU.items.map((item) => [item.label, item.to ?? item.action])).toEqual([
      ["공급사 센터 로그인", "/supplier"],
      ["입점 신청", "partner"],
      ["공급사 사용방법", "/how-to/supplier"]
    ]);
    expect(PUBLIC_SUPPLIER_MENU.footer?.href).toBe("https://www.doogofood.com/");
    expect(PUBLIC_MORE_SECTIONS.map((section) => [section.title, section.items.map((item) => item.label)])).toEqual([
      ["위탁셀러 판매 도구", ["이번 달 추천 상품", "백과사전", "마진계산기", "소싱 요청", "위탁셀러 사용방법"]],
      ["안내", ["공지사항", "1:1 톡상담", "공식홈페이지"]],
      ["공급사(입점 업체)", ["공급사 센터 로그인", "입점 신청", "공급사 사용방법"]]
    ]);
  });

  it("지금 화면이 든 묶음: 백과사전 아래 화면도 판매 도구, 사용방법은 대상마다 따로", () => {
    expect(publicMenuGroupOf("/")).toBeNull();
    expect(publicMenuGroupOf("/notices")).toBeNull();
    expect(publicMenuGroupOf("/keyword")).toBeNull();
    expect(publicMenuGroupOf("/encyclopedia")).toBe("tools");
    expect(publicMenuGroupOf("/encyclopedia/health/ingredients")).toBe("tools");
    expect(publicMenuGroupOf("/encyclopedia-old")).toBeNull();
    expect(publicMenuGroupOf("/margin")).toBe("tools");
    expect(publicMenuGroupOf("/margin/")).toBe("tools");
    expect(publicMenuGroupOf("/sourcing")).toBe("tools");
    expect(publicMenuGroupOf("/how-to/seller")).toBe("tools");
    expect(publicMenuGroupOf("/pick")).toBe("tools");
    expect(publicMenuGroupOf("/how-to/supplier")).toBe("supplier");
    expect(publicMenuGroupOf("/guide")).toBe("notice");
    const alerts = PUBLIC_MAIN_LINKS.find((item) => item.key === "alerts")!;
    expect(publicMenuItemActive(alerts, "/notices")).toBe(true);
    expect(publicMenuItemActive(alerts, "/sold-out")).toBe(true);
    expect(publicMenuItemActive(PUBLIC_MAIN_LINKS[0], "/")).toBe(true);
    expect(publicMenuItemActive(PUBLIC_MAIN_LINKS[0], "/new-products")).toBe(false);
  });
});

describe("위 줄 화면(PublicHeader)", () => {
  it("닫혀 있을 때: 위탁셀러 메뉴 링크 · 판매 도구 ▾ · 더보기 · 공급사 ▾ · 도매몰(새 창)", async () => {
    const nav = await renderHeader();
    expect(visibleLinks(nav)).toEqual(["단가표", "신규상품", "가격·품절", "키워드 분석N", "공지사항"]);
    expect(within(nav).getByRole("link", { name: "키워드 분석" }).getAttribute("href")).toBe("/keyword");
    expect(within(nav).getByRole("link", { name: "가격·품절" }).getAttribute("href")).toBe("/notices");
    expect(within(nav).getByRole("link", { name: "단가표" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("button", { name: /^판매 도구/ }).getAttribute("aria-expanded")).toBe("false");
    expect(within(nav).getByRole("button", { name: /^더보기/ }).getAttribute("aria-expanded")).toBe("false");
    const supplier = screen.getByRole("navigation", { name: "공급사 메뉴" });
    expect(within(supplier).getByRole("button", { name: /공급사/ }).getAttribute("aria-expanded")).toBe("false");
    expect(within(supplier).queryAllByRole("link")).toHaveLength(0);
    const mall = screen.getByRole("link", { name: /도매몰/ });
    expect(mall.getAttribute("href")).toBe("https://shop.baljuora.com/doogofood");
    expect(mall.getAttribute("target")).toBe("_blank");
    // 예전 위 줄 '공식홈페이지' 버튼은 공급사 ▾ 안으로
    expect(screen.queryByRole("link", { name: /공식홈페이지/ })).toBeNull();
    expect(await screen.findByRole("button", { name: "로그인 · 회원가입" })).toBeTruthy();
  });

  it("판매 도구 ▾: 펼치면 다섯 메뉴 · Esc로 닫고 버튼으로 돌아감 · 바깥을 누르면 닫힘", async () => {
    const nav = await renderHeader();
    const trigger = within(nav).getByRole("button", { name: /^판매 도구/ });
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const panel = document.getElementById(trigger.getAttribute("aria-controls") ?? "")!;
    expect(panel.hidden).toBe(false);
    expect(within(panel).getByText("위탁셀러 판매 도구")).toBeTruthy();
    expect(within(panel).getAllByRole("link").map((link) => [link.querySelector("b")?.textContent, link.getAttribute("href")])).toEqual([
      ["이번 달 추천 상품", "/pick"],
      ["백과사전", "/encyclopedia"],
      ["마진계산기", "/margin"],
      ["소싱 요청", "/sourcing"],
      ["위탁셀러 사용방법", "/how-to/seller"]
    ]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    fireEvent.click(trigger);
    expect(panel.hidden).toBe(false);
    fireEvent.pointerDown(screen.getByRole("button", { name: "바깥" }));
    expect(panel.hidden).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("한 번에 하나만: 판매 도구를 연 채 공급사를 누르면 판매 도구는 닫힘", async () => {
    const nav = await renderHeader();
    const tools = within(nav).getByRole("button", { name: /^판매 도구/ });
    const supplier = within(screen.getByRole("navigation", { name: "공급사 메뉴" })).getByRole("button", { name: /공급사/ });
    fireEvent.click(tools);
    fireEvent.pointerDown(supplier);
    fireEvent.click(supplier);
    expect(tools.getAttribute("aria-expanded")).toBe("false");
    expect(supplier.getAttribute("aria-expanded")).toBe("true");
  });

  it("공급사 ▾: 공급사 센터 로그인 · 입점 신청(창 열기) · 공급사 사용방법 · 공식홈페이지(새 창)", async () => {
    await renderHeader();
    const supplierNav = screen.getByRole("navigation", { name: "공급사 메뉴" });
    const trigger = within(supplierNav).getByRole("button", { name: /공급사/ });
    fireEvent.click(trigger);
    const panel = document.getElementById(trigger.getAttribute("aria-controls") ?? "")!;
    expect(within(panel).getByText("공급사(입점 업체)")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /공급사 센터 로그인/ }).getAttribute("href")).toBe("/supplier");
    expect(within(panel).getByRole("link", { name: /공급사 사용방법/ }).getAttribute("href")).toBe("/how-to/supplier");
    const company = within(panel).getByRole("link", { name: /두고푸드 공식홈페이지/ });
    expect(company.getAttribute("href")).toBe("https://www.doogofood.com/");
    expect(company.getAttribute("target")).toBe("_blank");
    expect(company.textContent).toContain("(새 창)");
    const opened = vi.fn();
    window.addEventListener("doogo:partner-open", opened);
    fireEvent.click(within(panel).getByRole("button", { name: /입점 신청/ }));
    window.removeEventListener("doogo:partner-open", opened);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(panel.hidden).toBe(true);
  });

  it("휴대폰 더보기: 판매 도구 · 안내 · 공급사 칸 → 고르면 그 화면으로 가고 닫힘", async () => {
    const nav = await renderHeader();
    const more = within(nav).getByRole("button", { name: /^더보기/ });
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(more.getAttribute("aria-label")).toBe("더보기 닫기");
    const sheet = document.getElementById(more.getAttribute("aria-controls") ?? "")!;
    expect(sheet.hidden).toBe(false);
    expect(within(sheet).getAllByRole("region").map((section) => section.getAttribute("aria-label"))).toEqual(["위탁셀러 판매 도구", "안내", "공급사(입점 업체)"]);
    expect(within(sheet).getByRole("link", { name: /1:1 톡상담/ }).getAttribute("href")).toBe("https://pf.kakao.com/_NyuVn");
    expect(within(sheet).getByRole("link", { name: /^공지사항/ }).getAttribute("href")).toBe("/guide");
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("link", { name: /^백과사전/ }));
    });
    expect(screen.getByTestId("where").textContent).toBe("/encyclopedia");
    expect(sheet.hidden).toBe(true);
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });

  it("지금 보는 화면 표시: 마진계산기 → 판매 도구 · 더보기 / 공급사 사용방법 → 공급사 / 품절이슈 → 가격·품절", async () => {
    let nav = await renderHeader("/margin");
    expect(within(nav).getByRole("button", { name: /^판매 도구/ }).className).toContain("is-current");
    expect(within(nav).getByRole("button", { name: /^더보기/ }).className).toContain("is-current");
    cleanup();
    nav = await renderHeader("/how-to/supplier");
    expect(within(nav).getByRole("button", { name: /^판매 도구/ }).className).not.toContain("is-current");
    expect(within(screen.getByRole("navigation", { name: "공급사 메뉴" })).getByRole("button", { name: /공급사/ }).className).toContain("is-current");
    cleanup();
    nav = await renderHeader("/sold-out");
    expect(within(nav).getByRole("link", { name: "가격·품절" }).getAttribute("aria-current")).toBe("page");
    expect(within(nav).getByRole("link", { name: "단가표" }).getAttribute("aria-current")).toBeNull();
  });
});
